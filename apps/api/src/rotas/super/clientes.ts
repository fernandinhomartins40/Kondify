/**
 * Clientes do /super (A14): detalhe, edição do cadastro, CSV, cadastro pelo dono, notas e a
 * decisão manual de acesso. Sem acesso de suporte vigente, nada de finanças do condomínio,
 * moradores ou documentos: só cadastro, responsáveis, números e a assinatura do SaaS.
 */
import { and, asc, desc, eq, inArray, like, or, sql } from 'drizzle-orm';
import { schema } from '@kondify/db';
import { diaEmSaoPaulo } from '@kondify/shared';
import { ConfiguracoesCondominio } from '@kondify/shared/api';
import { emailConvite, emailsSindico } from '@kondify/shared/emails';
import { comErroDoBanco, falha } from '../../http/erros.js';
import type { Contexto, Handlers, SaidaHandler } from '../../http/registrar.js';
import { gerarToken, hashToken } from '../../servicos/cripto.js';
import { enfileirarEmail } from '../../servicos/authEmail.js';
import {
  avisarSindicos,
  criarCondominioBase,
  lerTolerancia,
  valorCalculado,
} from '../../servicos/plataforma.js';
import { cancelamentoEmAndamento } from '../../servicos/saas.js';
import { COLUNAS, filtrosClientes, obterCondominio, resposta } from './clientesBase.js';
import { auditarSuper, montarCsv } from './comum.js';

const {
  assinaturasSaas,
  auditoria,
  condominios,
  convites,
  emailsPlataforma,
  estadoPlataforma,
  faturasSaas,
  jobs,
  membros,
  notasClientes,
  precosClientes,
  usuarios,
} = schema;
type Detalhe = SaidaHandler<'superClienteDetalhe'>;
const VALIDADE_CONVITE_MS = 7 * 24 * 60 * 60_000;
const LIMITE_CSV = 5000;

export function respostaPreco(p: typeof precosClientes.$inferSelect) {
  return {
    id: p.id,
    valorMensalCentavos: p.valorMensalCentavos,
    descontoPercentual: p.descontoPercentual,
    validoAte: p.validoAte,
    motivo: p.motivo,
    criadoEm: p.criadoEm.toISOString(),
    revogadoEm: p.revogadoEm?.toISOString() ?? null,
  };
}

export const respostaFatura = (
  f: typeof faturasSaas.$inferSelect,
  condominioNome: string,
): Detalhe['faturas'][number] => ({
  id: f.id,
  condominioId: f.condominioId,
  condominioNome,
  competencia: f.competencia,
  valorCentavos: f.valorCentavos,
  vencimento: f.vencimento,
  status: f.status as Detalhe['faturas'][number]['status'],
  pagoEm: f.pagoEm?.toISOString() ?? null,
});

/** Trava o cliente: decisões de acesso andam uma por vez. */
async function travar(ctx: Contexto<'superAcesso'>, id: string) {
  const [c] = await ctx.tx
    .select()
    .from(condominios)
    .where(eq(condominios.id, id))
    .for('no key update');
  if (!c) throw falha('nao_encontrado');
  return c;
}

export const handlersSuperClientes: Handlers = {
  async superClienteDetalhe(ctx) {
    const { tx, agora } = ctx;
    const { id } = ctx.params;
    const cliente = await obterCondominio(tx, id, agora);
    const [c] = await tx
      .select({ c: condominios, porNome: usuarios.nome })
      .from(condominios)
      .leftJoin(usuarios, eq(usuarios.id, condominios.acessoManualPor))
      .where(eq(condominios.id, id));
    const responsaveis = await tx
      .select({ nome: usuarios.nome, email: usuarios.email, papel: membros.papel })
      .from(membros)
      .innerJoin(usuarios, eq(usuarios.id, membros.usuarioId))
      .where(
        and(
          eq(membros.condominioId, id),
          eq(membros.ativo, true),
          inArray(membros.papel, ['sindico', 'subsindico']),
        ),
      )
      .orderBy(asc(membros.papel), asc(usuarios.nome));
    const conv = await tx
      .select({ email: convites.email, status: convites.status, expiraEm: convites.expiraEm })
      .from(convites)
      .where(
        and(
          eq(convites.condominioId, id),
          eq(convites.papel, 'sindico'),
          eq(convites.status, 'pendente'),
        ),
      )
      .orderBy(desc(convites.criadoEm))
      .limit(5);
    const [moradores] = await tx
      .select({ n: sql<number>`count(distinct ${membros.usuarioId})::int` })
      .from(membros)
      .where(
        and(eq(membros.condominioId, id), eq(membros.ativo, true), eq(membros.papel, 'morador')),
      );
    const [a] = await tx.select().from(assinaturasSaas).where(eq(assinaturasSaas.condominioId, id));
    const [pedido] = await tx
      .select({ status: jobs.status, payload: jobs.payload })
      .from(jobs)
      .where(eq(jobs.chaveUnica, `saas.contratar:${id}`));
    const andamento = !!pedido && ['pendente', 'executando', 'falhou'].includes(pedido.status);
    const semResposta =
      !!pedido &&
      pedido.status === 'morto' &&
      !!(pedido.payload as { criacaoIniciada?: boolean }).criacaoIniciada;
    const faturas = await tx
      .select()
      .from(faturasSaas)
      .where(eq(faturasSaas.condominioId, id))
      .orderBy(desc(faturasSaas.vencimento))
      .limit(12);
    const emails = await tx
      .select()
      .from(emailsPlataforma)
      .where(eq(emailsPlataforma.condominioId, id))
      .orderBy(desc(emailsPlataforma.criadoEm))
      .limit(20);
    const notas = await tx
      .select({ n: notasClientes, autorNome: usuarios.nome })
      .from(notasClientes)
      .leftJoin(usuarios, eq(usuarios.id, notasClientes.autorId))
      .where(eq(notasClientes.condominioId, id))
      .orderBy(desc(notasClientes.criadoEm))
      .limit(50);
    const historico = await tx
      .select({
        acao: auditoria.acao,
        usuarioNome: usuarios.nome,
        em: auditoria.em,
        motivo: sql<string | null>`${auditoria.depois} ->> 'motivo'`,
      })
      .from(auditoria)
      .leftJoin(usuarios, eq(usuarios.id, auditoria.usuarioId))
      .where(
        and(
          eq(auditoria.condominioId, id),
          or(like(auditoria.acao, 'super.%'), like(auditoria.acao, 'saas.%')),
        ),
      )
      .orderBy(desc(auditoria.em))
      .limit(30);
    const precos = await tx
      .select()
      .from(precosClientes)
      .where(eq(precosClientes.condominioId, id))
      .orderBy(desc(precosClientes.criadoEm))
      .limit(20);
    const vinculada = !!a?.asaasAssinaturaId;
    return {
      cliente,
      cadastro: {
        razaoSocial: c!.c.razaoSocial,
        nomeFantasia: c!.c.nomeFantasia,
        cnpj: c!.c.cnpj,
        tipo: c!.c.tipo as Detalhe['cadastro']['tipo'],
        endereco: c!.c.endereco as Detalhe['cadastro']['endereco'],
      },
      responsaveis,
      convitesSindico: conv.map((x) => ({
        email: x.email ?? '',
        status: x.expiraEm <= agora ? 'expirado' : x.status,
        expiraEm: x.expiraEm.toISOString(),
      })),
      numeros: {
        unidades: cliente.unidades,
        membrosAtivos: cliente.membrosAtivos,
        moradores: moradores!.n,
      },
      acesso: {
        acessoManualMotivo: c!.c.acessoManualMotivo,
        acessoManualPorNome: c!.porNome,
        acessoManualEm: c!.c.acessoManualEm?.toISOString() ?? null,
      },
      assinatura: {
        vinculada,
        ambiente: (a?.asaasAmbiente ?? null) as Detalhe['assinatura']['ambiente'],
        formaPagamento: (a?.formaPagamento ?? null) as Detalhe['assinatura']['formaPagamento'],
        valorCentavos: a?.valorCentavos ?? 0,
        proximoVencimento: a?.proximoVencimento ?? null,
        emProcessamento: andamento,
        criacaoSemResposta: semResposta,
      },
      preco: {
        atualCentavos: vinculada ? a!.valorCentavos : null,
        calculadoCentavos: await valorCalculado(tx, ctx.deps.config, id, cliente.unidades, agora),
        precosCliente: precos.map(respostaPreco),
      },
      faturas: faturas.map((f) => respostaFatura(f, cliente.nomeFantasia)),
      emails: emails.map((e) => ({
        id: e.id,
        tipo: e.tipo,
        status: e.status as Detalhe['emails'][number]['status'],
        destinatario: e.destinatarioMascarado,
        condominioNome: cliente.nomeFantasia,
        criadoEm: e.criadoEm.toISOString(),
        enviadoEm: e.enviadoEm?.toISOString() ?? null,
      })),
      notas: notas.map(({ n, autorNome }) => ({
        id: n.id,
        autorNome,
        texto: n.texto,
        criadoEm: n.criadoEm.toISOString(),
      })),
      historico: historico.map((h) => ({ ...h, em: h.em.toISOString() })),
    };
  },

  async superClienteAtualizar(ctx) {
    const { id } = ctx.params;
    const { motivo, ...dados } = ctx.corpo;
    const [antes] = await ctx.tx
      .select()
      .from(condominios)
      .where(eq(condominios.id, id))
      .for('no key update');
    if (!antes) throw falha('nao_encontrado');
    const mudou = Object.fromEntries(
      Object.entries(dados).filter(
        ([k, v]) =>
          v !== undefined && JSON.stringify(v) !== JSON.stringify(antes[k as keyof typeof antes]),
      ),
    );
    if (!Object.keys(mudou).length) return obterCondominio(ctx.tx, id, ctx.agora);
    await comErroDoBanco(
      ctx.tx
        .update(condominios)
        .set({ ...mudou, atualizadoEm: ctx.agora })
        .where(eq(condominios.id, id)),
      { '23505': 'Este CNPJ já está cadastrado em outro condomínio.' },
    );
    await auditarSuper(ctx, 'cadastro_alterado', 'condominio', id, {
      condominioId: id,
      antes: Object.fromEntries(Object.keys(mudou).map((k) => [k, antes[k as keyof typeof antes]])),
      depois: { ...mudou, motivo },
    });
    return obterCondominio(ctx.tx, id, ctx.agora);
  },

  async superClientesCsv(ctx) {
    const tolerancia = await lerTolerancia(ctx.tx, ctx.agora);
    const linhas = await ctx.tx
      .select({ ...COLUNAS, razaoSocial: condominios.razaoSocial })
      .from(condominios)
      .where(and(...filtrosClientes(ctx.query, ctx.agora, tolerancia)))
      .orderBy(asc(condominios.nomeFantasia))
      .limit(LIMITE_CSV);
    const conteudo = montarCsv(
      [
        'Nome',
        'Razão social',
        'CNPJ',
        'Situação',
        'Acesso',
        'Teste até',
        'Unidades',
        'Membros',
        'Cliente desde',
      ],
      linhas.map((l) => {
        const r = resposta(l, ctx.agora, tolerancia);
        return [
          r.nomeFantasia,
          l.razaoSocial,
          r.cnpj,
          r.statusAssinatura,
          r.escrita ? (r.motivoAcesso === 'liberacao_manual' ? 'liberado' : 'normal') : 'limitado',
          r.pilotoAte ?? '',
          r.unidades,
          r.membrosAtivos,
          diaEmSaoPaulo(l.criadoEm),
        ];
      }),
    );
    await auditarSuper(ctx, 'clientes_exportados', 'condominio', 'csv', {
      depois: { linhas: linhas.length },
    });
    return { nome: `clientes-${diaEmSaoPaulo(ctx.agora)}.csv`, conteudo };
  },

  /** Cria o cliente e convida o síndico. A mesma chave devolve o mesmo cliente. */
  async superClienteCriar(ctx) {
    const { sindico, motivo, chave, diaVencimento, ...dados } = ctx.corpo;
    const marca = `cliente-criado:${chave}`;
    // O FOR UPDATE abaixo não trava uma linha que ainda não existe: sem esta trava, dois pedidos
    // simultâneos com a mesma chave seguiriam juntos, e o segundo cairia no CNPJ único (409).
    await ctx.tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${marca}, 0))`);
    const [ja] = await ctx.tx
      .select()
      .from(estadoPlataforma)
      .where(eq(estadoPlataforma.chave, marca))
      .for('update');
    if (ja)
      return obterCondominio(
        ctx.tx,
        (ja.valor as { condominioId: string }).condominioId,
        ctx.agora,
      );
    const c = await criarCondominioBase(
      ctx.tx,
      ctx.deps.config,
      { ...dados, configuracoes: ConfiguracoesCondominio.parse({ cobranca: { diaVencimento } }) },
      ctx.agora,
    );
    const token = gerarToken(32);
    await ctx.tx.insert(convites).values({
      condominioId: c.id,
      nome: sindico.nome,
      email: sindico.email,
      papel: 'sindico',
      tokenHash: hashToken(ctx.deps.config, token),
      expiraEm: new Date(ctx.agora.getTime() + VALIDADE_CONVITE_MS),
      criadoPor: ctx.usuario.id,
      criadoEm: ctx.agora,
    });
    // Na mesma transação: não há convite sem e-mail, nem e-mail sem convite.
    await enfileirarEmail(
      ctx.tx,
      sindico.email,
      emailConvite({
        appUrl: ctx.deps.config.appUrl,
        nome: sindico.nome,
        condominio: c.nomeFantasia,
        papel: 'sindico',
        link: `${ctx.deps.config.appUrl}/convite/${token}`,
      }),
      ctx.agora,
      { condominioId: c.id },
    );
    await ctx.tx.insert(estadoPlataforma).values({ chave: marca, valor: { condominioId: c.id } });
    await auditarSuper(ctx, 'cliente_criado', 'condominio', c.id, {
      condominioId: c.id,
      depois: { ...dados, diaVencimento, pilotoAte: c.pilotoAte, motivo },
    });
    return obterCondominio(ctx.tx, c.id, ctx.agora);
  },

  async superNotaCriar(ctx) {
    const { id } = ctx.params;
    const [c] = await ctx.tx
      .select({ id: condominios.id })
      .from(condominios)
      .where(eq(condominios.id, id));
    if (!c) throw falha('nao_encontrado');
    await ctx.tx.insert(notasClientes).values({
      condominioId: id,
      autorId: ctx.usuario.id,
      texto: ctx.corpo.texto,
      criadoEm: ctx.agora,
    });
    await auditarSuper(ctx, 'nota_criada', 'condominio', id, { condominioId: id });
    return { ok: true as const };
  },

  /**
   * Decisão manual: liberar até uma data (inclusive) ou sem prazo, bloquear, ou voltar à
   * regra normal. O worker e os eventos do Asaas nunca mexem nestas colunas.
   */
  async superAcesso(ctx) {
    const { id } = ctx.params;
    const c = await travar(ctx, id);
    const e = ctx.corpo;
    const hoje = diaEmSaoPaulo(ctx.agora);
    if (e.acao === 'liberar' && e.ate && e.ate < hoje)
      throw falha('validacao', 'A data precisa ser hoje ou depois.', { ate: 'Data no passado.' });
    if (e.acao === 'liberar' && (await cancelamentoEmAndamento(ctx.tx, id)))
      throw falha('conflito', 'O cancelamento no Asaas ainda não terminou.');
    const depois =
      e.acao === 'regra_normal'
        ? { acessoManual: null, acessoManualAte: null }
        : e.acao === 'liberar'
          ? { acessoManual: 'liberado', acessoManualAte: e.ate }
          : { acessoManual: 'bloqueado', acessoManualAte: null };
    await ctx.tx
      .update(condominios)
      .set({
        ...depois,
        acessoManualMotivo: e.acao === 'regra_normal' ? null : e.motivo,
        acessoManualPor: e.acao === 'regra_normal' ? null : ctx.usuario.id,
        acessoManualEm: e.acao === 'regra_normal' ? null : ctx.agora,
        atualizadoEm: ctx.agora,
      })
      .where(eq(condominios.id, id));
    await auditarSuper(ctx, `acesso_${e.acao}`, 'condominio', id, {
      condominioId: id,
      antes: { acessoManual: c.acessoManual, acessoManualAte: c.acessoManualAte },
      depois: { ...depois, motivo: e.motivo },
    });
    if (e.acao === 'liberar')
      await avisarSindicos(
        ctx.tx,
        ctx.deps.config,
        {
          condominioId: id,
          condominio: c.nomeFantasia,
          tipo: 'liberacao_concedida',
          chave: `liberacao:${id}:${ctx.agora.getTime()}`,
          montar: (b) => emailsSindico.liberacaoConcedida({ ...b, ate: e.ate }),
        },
        ctx.agora,
      );
    return obterCondominio(ctx.tx, id, ctx.agora);
  },
};
