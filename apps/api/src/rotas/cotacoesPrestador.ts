/**
 * Área do prestador (PRD §5.5): cadastro pelo convite, cotações e propostas. As rotas rodam com o
 * papel da plataforma, sem RLS: toda consulta filtra pelo prestador da sessão.
 */
import { and, desc, eq, gt, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { schema, uuidv7, type Transacao } from '@kondify/db';
import { GESTAO, diaEmSaoPaulo } from '@kondify/shared';
import { Uuid } from '@kondify/shared/api';
import type { Usuario } from '../contexto.js';
import { comErroDoBanco, falha } from '../http/erros.js';
import type { Contexto, Handlers, SaidaHandler } from '../http/registrar.js';
import { auditar } from '../servicos/auditoria.js';
import { LIMITE_LOGIN_CONTA, buscarUsuarioPorEmail, chaveLoginConta } from '../servicos/auth.js';
import { refsDeArquivos } from '../servicos/comunidadeArquivos.js';
import { avisar, comPapel } from '../servicos/comunidadeAvisos.js';
import { criarCursor, lerCursor } from '../servicos/condominio.js';
import { exigirAberta, textoDoPedido, travarCotacao, type Cotacao } from '../servicos/cotacoes.js';
import { hashToken } from '../servicos/cripto.js';
import { bloqueioAtivo, registrarFalha, zerarFalhas } from '../servicos/ratelimit.js';
import { conferirSenha, gerarHashSenha, problemaNaSenha } from '../servicos/senhas.js';
import { revogarSessao } from '../servicos/sessao.js';
import { iniciarSessao, resumoUsuario } from './auth.js';

const {
  condominios,
  contratos,
  cotacaoConvites,
  cotacoes,
  membros,
  prestadores,
  propostas,
  usuarios,
} = schema;

type Resposta = SaidaHandler<'pCotacao'>;

/** Convites deste prestador que ainda valem: respondidos, ou dentro do prazo. */
const convitesDe = (prestadorId: string, agora: Date) =>
  and(
    eq(cotacaoConvites.prestadorId, prestadorId),
    or(
      eq(cotacaoConvites.status, 'respondido'),
      and(
        or(eq(cotacaoConvites.status, 'enviado'), eq(cotacaoConvites.status, 'visualizado')),
        gt(cotacaoConvites.expiraEm, agora),
      ),
    ),
  );

async function buscar(
  ctx: Contexto<'pCotacoes'> | Contexto<'pCotacao'>,
  filtro: ReturnType<typeof eq> | undefined,
  limite: number,
) {
  return (
    ctx.tx
      .select({
        c: cotacoes,
        conviteId: cotacaoConvites.id,
        condominioNome: condominios.nomeFantasia,
        proposta: propostas,
      })
      .from(cotacaoConvites)
      .innerJoin(cotacoes, eq(cotacoes.id, cotacaoConvites.cotacaoId))
      .innerJoin(condominios, eq(condominios.id, cotacoes.condominioId))
      // Só a proposta dele: as dos outros nunca entram na consulta.
      .leftJoin(
        propostas,
        and(eq(propostas.cotacaoId, cotacoes.id), eq(propostas.prestadorId, ctx.prestadorId)),
      )
      .where(and(convitesDe(ctx.prestadorId, ctx.agora), ne(cotacoes.status, 'cancelada'), filtro))
      .orderBy(desc(cotacoes.id))
      .limit(limite)
  );
}

async function comoResposta(
  tx: Transacao,
  linhas: Awaited<ReturnType<typeof buscar>>,
): Promise<Resposta[]> {
  const refs = await refsDeArquivos(
    tx,
    linhas.flatMap((l) => l.c.anexos as string[]),
  );
  return linhas.map(({ c, condominioNome, proposta }) => ({
    id: c.id,
    condominioNome,
    titulo: c.titulo,
    descricao: textoDoPedido(c),
    prazoResposta: c.prazoResposta,
    anexos: refs(c.anexos),
    minhaProposta: proposta && {
      id: proposta.id,
      valorCentavos: proposta.valorCentavos,
      status: statusParaPrestador(c, proposta.status),
    },
  }));
}

/** O resultado só aparece depois da contratação: antes, a escolha ainda pode mudar. */
function statusParaPrestador(c: Cotacao, status: string) {
  return (c.status === 'contratada' ? status : 'enviada') as NonNullable<
    Resposta['minhaProposta']
  >['status'];
}

/** Passa os convites do cadastro provisório para a conta de prestador que a pessoa já tinha. */
async function moverConvites(tx: Transacao, de: string, para: string) {
  await tx
    .update(cotacaoConvites)
    .set({ prestadorId: para })
    .where(
      and(
        eq(cotacaoConvites.prestadorId, de),
        sql`not exists (select 1 from cotacao_convites outro
          where outro.cotacao_id = cotacao_convites.cotacao_id
            and outro.prestador_id = ${para}::uuid)`,
      ),
    );
}

export const handlersPrestador: Handlers = {
  async pCadastro(ctx) {
    const { config, rateLimit } = ctx.deps;
    const e = ctx.corpo;
    const tokenHash = hashToken(config, e.token);
    const convite = await ctx.plataforma(async (tx) => {
      const [c] = await tx
        .select({ id: cotacaoConvites.id, prestador: prestadores })
        .from(cotacaoConvites)
        .innerJoin(prestadores, eq(prestadores.id, cotacaoConvites.prestadorId))
        .innerJoin(cotacoes, eq(cotacoes.id, cotacaoConvites.cotacaoId))
        .where(
          and(
            eq(cotacaoConvites.tokenHash, tokenHash),
            gt(cotacaoConvites.expiraEm, ctx.agora),
            eq(cotacoes.status, 'aberta'),
          ),
        );
      return c && { ...c, existente: await buscarUsuarioPorEmail(tx, c.prestador.email) };
    });
    if (!convite) throw falha('token_invalido');
    const { prestador, existente } = convite;
    if (prestador.usuarioId)
      throw falha('estado_invalido', 'Este cadastro já foi feito. Entre com sua senha.');
    // O convite foi enviado a este e-mail: aceitar outro criaria uma conta sem confirmação.
    if (e.email !== prestador.email) {
      const erro = 'Use o e-mail que recebeu o convite.';
      throw falha('validacao', erro, { email: erro });
    }

    let novoHash: string | null = null;
    if (existente) {
      // Conta que já existe: só com a senha dela, e com o mesmo bloqueio do login.
      const chave = chaveLoginConta(config, existente.email);
      if (rateLimit && (await ctx.plataforma((tx) => bloqueioAtivo(tx, chave, ctx.agora))))
        throw falha('conta_bloqueada');
      if (!(await conferirSenha(existente.senhaHash, e.senha))) {
        if (rateLimit)
          await ctx.plataforma((tx) => registrarFalha(tx, chave, LIMITE_LOGIN_CONTA, ctx.agora));
        throw falha('credenciais_invalidas', 'Este e-mail já tem conta. Use a senha dela.');
      }
      if (rateLimit) await ctx.plataforma((tx) => zerarFalhas(tx, chave));
    } else {
      const problema = problemaNaSenha(e.senha, { email: e.email, nome: e.nome });
      if (problema) throw falha('validacao', problema, { senha: problema });
      novoHash = await gerarHashSenha(e.senha);
    }

    const usuario = await comErroDoBanco(
      ctx.plataforma(async (tx) => {
        // Uso único: o hash sai do convite, e o segundo pedido não acha mais nada.
        const [usado] = await tx
          .update(cotacaoConvites)
          .set({ tokenHash: `usado:${convite.id}`, status: 'visualizado' })
          .where(and(eq(cotacaoConvites.id, convite.id), eq(cotacaoConvites.tokenHash, tokenHash)))
          .returning({ id: cotacaoConvites.id });
        if (!usado) return null;
        let u: Usuario;
        if (existente) {
          u = existente;
          if (!u.termosAceitosEm)
            await tx
              .update(usuarios)
              .set({ termosAceitosEm: ctx.agora })
              .where(eq(usuarios.id, u.id));
        } else {
          const [novo] = await tx
            .insert(usuarios)
            .values({
              id: uuidv7(ctx.agora.getTime()),
              nome: e.nome,
              email: e.email,
              telefone: e.telefone,
              senhaHash: novoHash,
              termosAceitosEm: ctx.agora,
              criadoEm: ctx.agora,
            })
            .returning();
          u = novo!;
        }
        const [meu] = await tx
          .select({ id: prestadores.id })
          .from(prestadores)
          .where(eq(prestadores.usuarioId, u.id));
        if (meu) await moverConvites(tx, prestador.id, meu.id);
        else {
          const [vinculado] = await tx
            .update(prestadores)
            .set({ usuarioId: u.id, nome: e.nome, documento: e.documento, telefone: e.telefone })
            .where(and(eq(prestadores.id, prestador.id), isNull(prestadores.usuarioId)))
            .returning({ id: prestadores.id });
          if (!vinculado) return null;
        }
        await auditar(
          tx,
          {
            usuarioId: u.id,
            acao: 'prestador.cadastrado',
            entidade: 'prestador',
            entidadeId: meu?.id ?? prestador.id,
            origem: ctx.origem,
          },
          ctx.agora,
        );
        if (ctx.req.usuario) await revogarSessao(tx, ctx.req.usuario.sessaoId, ctx.agora);
        await iniciarSessao(ctx, tx, u, ctx.origem);
        return u;
      }),
      // Não diz se foi o documento ou o e-mail (R1-08).
      { '23505': 'Não foi possível concluir o cadastro com estes dados. Fale com o condomínio.' },
    );
    if (!usuario) throw falha('token_invalido');
    if (usuario.totpAtivo) return { etapa: 'totp' as const };
    return { etapa: 'ok' as const, usuario: resumoUsuario(usuario) };
  },

  async pCotacoes(ctx) {
    const { cursor, limite } = ctx.query;
    const linhas = await buscar(
      ctx,
      cursor ? lt(cotacoes.id, lerCursor(Uuid, cursor)) : undefined,
      limite + 1,
    );
    const pagina = linhas.slice(0, limite);
    return {
      itens: await comoResposta(ctx.tx, pagina),
      proximoCursor: linhas.length > limite ? criarCursor(pagina.at(-1)!.c.id) : null,
    };
  },

  async pCotacao(ctx) {
    const linhas = await buscar(ctx, eq(cotacoes.id, ctx.params.id), 1);
    const [r] = await comoResposta(ctx.tx, linhas);
    if (!r) throw falha('nao_encontrado');
    await ctx.tx
      .update(cotacaoConvites)
      .set({ status: 'visualizado' })
      .where(
        and(eq(cotacaoConvites.id, linhas[0]!.conviteId), eq(cotacaoConvites.status, 'enviado')),
      );
    return r;
  },

  async pPropostaEnviar(ctx) {
    const { cotacaoId, anexoId, ...dados } = ctx.corpo;
    const { tx, prestadorId, agora } = ctx;
    const doConvite = and(eq(cotacaoConvites.cotacaoId, cotacaoId), convitesDe(prestadorId, agora));
    const [convidado] = await tx
      .select({ id: cotacaoConvites.id })
      .from(cotacaoConvites)
      .where(doConvite);
    // Sem convite, a cotação não existe para este prestador.
    if (!convidado) throw falha('nao_encontrado');
    const c = await travarCotacao(tx, cotacaoId);
    exigirAberta(c, agora);
    if (anexoId) {
      const erro = 'O envio de anexo ainda não está disponível. Descreva nas condições.';
      throw falha('validacao', erro, { anexoId: erro });
    }
    if (dados.validade < diaEmSaoPaulo(agora)) {
      const erro = 'A validade não pode estar no passado.';
      throw falha('validacao', erro, { validade: erro });
    }
    const valores = { ...dados, condicoes: dados.condicoes || null };
    const [p] = await tx
      .insert(propostas)
      .values({
        ...valores,
        cotacaoId,
        prestadorId,
        condominioId: c.condominioId,
        criadoEm: agora,
        atualizadoEm: agora,
      })
      .onConflictDoUpdate({
        target: [propostas.cotacaoId, propostas.prestadorId],
        set: { ...valores, atualizadoEm: agora },
      })
      .returning();
    await tx
      .update(cotacaoConvites)
      .set({ status: 'respondido' })
      .where(eq(cotacaoConvites.id, convidado.id));
    // Transação da plataforma: o filtro do condomínio é explícito (aqui o RLS não filtra).
    await avisar(
      { tx, condominio: { id: c.condominioId }, usuario: ctx.usuario, agora },
      `proposta:${p!.id}`,
      and(eq(membros.condominioId, c.condominioId), comPapel(GESTAO)),
      {
        categoria: 'aprovacao',
        titulo: 'Nova proposta em cotação',
        corpo: 'Uma cotação do condomínio recebeu uma proposta.',
        corpoEmail: `A cotação "${c.titulo}" recebeu uma proposta. Compare as propostas no Kondify.`,
        caminho: '/gestao/cotacoes',
      },
    );
    await auditar(
      tx,
      {
        condominioId: c.condominioId,
        usuarioId: ctx.usuario.id,
        acao: 'cotacao.proposta',
        entidade: 'cotacao',
        entidadeId: c.id,
        depois: { propostaId: p!.id, valorCentavos: p!.valorCentavos },
        origem: ctx.origem,
      },
      agora,
    );
    return {
      id: p!.id,
      cotacaoId,
      valorCentavos: p!.valorCentavos,
      status: 'enviada' as const,
      enviadaEm: p!.atualizadoEm.toISOString(),
    };
  },

  async pContratos(ctx) {
    const linhas = await ctx.tx
      .select()
      .from(contratos)
      .where(eq(contratos.prestadorId, ctx.prestadorId))
      .orderBy(desc(contratos.id));
    return {
      itens: linhas.map((c) => ({
        ...c,
        status: c.status as SaidaHandler<'pContratos'>['itens'][number]['status'],
      })),
    };
  },
};
