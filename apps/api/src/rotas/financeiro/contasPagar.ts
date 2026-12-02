/**
 * Contas a pagar (PRD §7.6). Acima do limite, só conselheiros decidem (`aprovacoesNecessarias` > 0,
 * fixado no envio). Até o limite, só o síndico ou o subsíndico (`aprovacoesNecessarias` = 0).
 * O pagamento é apenas registrado: nenhum dinheiro passa pela plataforma.
 */
import { and, asc, desc, eq, inArray, type SQL } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { CONSELHO, GESTAO, competenciaDoDia } from '@kondify/shared';
import { falha } from '../../http/erros.js';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import { avisarContaDecidida, avisarContaParaAprovar } from '../../servicos/avisosFinanceiro.js';
import { hashCpf } from '../../servicos/cripto.js';
import {
  exigirArquivo,
  exigirConta,
  exigirFornecedor,
  exigirPlano,
  lancar,
  lerConfiguracoes,
} from '../../servicos/financeiroBase.js';
import { depoisDe, paginar, registrar, tem, type Quem } from './comum.js';

const { aprovacoes, arquivos, contasAPagar, fornecedores, membros, prestadores, usuarios } = schema;

type Resposta = SaidaHandler<'contaPagarObter'>;
type Conta = typeof contasAPagar.$inferSelect;

async function buscar(tx: Transacao, filtro: SQL | undefined, limite: number): Promise<Resposta[]> {
  const linhas = await tx
    .select({ c: contasAPagar, fornecedorNome: fornecedores.nome, anexo: arquivos })
    .from(contasAPagar)
    .innerJoin(fornecedores, eq(fornecedores.id, contasAPagar.fornecedorId))
    .leftJoin(arquivos, eq(arquivos.id, contasAPagar.anexoId))
    .where(filtro)
    .orderBy(desc(contasAPagar.vencimento), desc(contasAPagar.id))
    .limit(limite);
  if (!linhas.length) return [];
  const decisoes = await tx
    .select({ a: aprovacoes, nome: usuarios.nome })
    .from(aprovacoes)
    .innerJoin(membros, eq(membros.id, aprovacoes.membroId))
    .innerJoin(usuarios, eq(usuarios.id, membros.usuarioId))
    .where(
      inArray(
        aprovacoes.contaPagarId,
        linhas.map((l) => l.c.id),
      ),
    )
    .orderBy(asc(aprovacoes.em), asc(aprovacoes.id));
  return linhas.map(({ c, fornecedorNome, anexo }) => ({
    ...c,
    status: c.status as Resposta['status'],
    fornecedorNome,
    aprovacoes: decisoes
      .filter((d) => d.a.contaPagarId === c.id)
      .map(({ a, nome }) => ({
        membroNome: nome,
        decisao: a.decisao as 'aprovada' | 'reprovada',
        comentario: a.comentario,
        em: a.em.toISOString(),
      })),
    anexo: anexo && {
      id: anexo.id,
      nome: anexo.nomeOriginal,
      tipo: anexo.tipoMime,
      tamanho: anexo.tamanho,
    },
  }));
}

async function obter(tx: Transacao, id: string): Promise<Resposta> {
  const [c] = await buscar(tx, eq(contasAPagar.id, id), 1);
  if (!c) throw falha('nao_encontrado');
  return c;
}

/** A trava serializa aprovar, reprovar, pagar e cancelar a mesma conta. */
async function travar(tx: Transacao, id: string): Promise<Conta> {
  const [c] = await tx.select().from(contasAPagar).where(eq(contasAPagar.id, id)).for('update');
  if (!c) throw falha('nao_encontrado');
  return c;
}

/**
 * Quantos conselheiros precisam aprovar (0 = basta o síndico). Nunca mais que os conselheiros
 * ativos, senão a conta ficaria presa; sem nenhum, o envio é recusado (o rascunho pode existir).
 */
async function aprovacoesExigidas(
  ctx: Quem,
  valorCentavos: number,
  enviando: boolean,
): Promise<number> {
  const { aprovacao } = await lerConfiguracoes(ctx.tx, ctx.condominio.id);
  if (valorCentavos <= aprovacao.valorLimiteCentavos) return 0;
  const { length: ativos } = await ctx.tx
    .selectDistinct({ id: membros.usuarioId })
    .from(membros)
    .where(
      and(
        eq(membros.condominioId, ctx.condominio.id),
        eq(membros.papel, 'conselheiro'),
        eq(membros.ativo, true),
      ),
    );
  if (!ativos) {
    if (!enviando) return aprovacao.aprovacoesNecessarias;
    throw falha(
      'conflito',
      'Esta despesa passa do limite e precisa do conselho, mas o condomínio não tem conselheiro ativo. Cadastre um conselheiro ou ajuste o limite nas configurações.',
    );
  }
  return aprovacao.maioriaDoConselho
    ? Math.floor(ativos / 2) + 1
    : Math.min(aprovacao.aprovacoesNecessarias, ativos);
}

/** Conselheiro não decide sobre despesa em que ele é o fornecedor (PRD §7.6). */
async function recusarProprioFornecedor(ctx: Quem, c: Conta): Promise<void> {
  const [f] = await ctx.tx
    .select({ documento: fornecedores.documento })
    .from(fornecedores)
    .where(eq(fornecedores.id, c.fornecedorId));
  const documento = f!.documento;
  const { cpfHash } = ctx.usuario;
  // Sem CPF não dá para saber se é a mesma pessoa: recusa.
  if (documento.length === 11 && !cpfHash)
    throw falha(
      'proibido',
      'O fornecedor é pessoa física e o seu cadastro não tem CPF. Outro conselheiro precisa decidir.',
    );
  const [prestador] = await ctx.tx
    .select({ id: prestadores.id })
    .from(prestadores)
    .where(and(eq(prestadores.usuarioId, ctx.usuario.id), eq(prestadores.documento, documento)));
  if (prestador || (documento.length === 11 && hashCpf(ctx.deps.config, documento) === cpfHash))
    throw falha('proibido', 'Você é o fornecedor desta despesa e não pode decidir sobre ela.');
}

async function decidir(
  ctx: Quem,
  id: string,
  decisao: 'aprovada' | 'reprovada',
  comentario: string | undefined,
): Promise<Resposta> {
  const c = await travar(ctx.tx, id);
  if (c.status !== 'aguardando_aprovacao')
    throw falha('estado_invalido', 'Esta conta não está aguardando aprovação.');
  const doConselho = c.aprovacoesNecessarias > 0;
  const papeis = doConselho ? CONSELHO : GESTAO;
  if (!tem(ctx, papeis))
    throw falha(
      'proibido',
      doConselho
        ? 'Esta despesa passa do limite: só o conselho pode decidir.'
        : 'Despesa dentro do limite: quem decide é o síndico.',
    );
  if (doConselho) await recusarProprioFornecedor(ctx, c);

  // Conta pessoas, não vínculos: a mesma pessoa pode ter mais de um registro de membro.
  const anteriores = await ctx.tx
    .selectDistinct({ usuarioId: membros.usuarioId })
    .from(aprovacoes)
    .innerJoin(membros, eq(membros.id, aprovacoes.membroId))
    .where(eq(aprovacoes.contaPagarId, id));
  if (anteriores.some((a) => a.usuarioId === ctx.usuario.id))
    throw falha('conflito', 'Você já registrou sua decisão sobre esta conta.');
  const [membro] = await ctx.tx
    .select({ id: membros.id })
    .from(membros)
    .where(
      and(
        eq(membros.usuarioId, ctx.usuario.id),
        eq(membros.ativo, true),
        inArray(membros.papel, [...papeis]),
      ),
    )
    .limit(1);
  if (!membro) throw falha('proibido');
  await ctx.tx.insert(aprovacoes).values({
    condominioId: ctx.condominio.id,
    contaPagarId: id,
    membroId: membro.id,
    decisao,
    comentario: comentario || null,
    em: ctx.agora,
  });

  // Uma reprovação encerra a conta, então todas as decisões anteriores são aprovações.
  const status =
    decisao === 'reprovada'
      ? 'reprovada'
      : anteriores.length + 1 >= c.aprovacoesNecessarias
        ? 'aprovada'
        : c.status;
  await ctx.tx.update(contasAPagar).set({ status }).where(eq(contasAPagar.id, id));
  if (status !== c.status) await avisarContaDecidida(ctx, id, c.criadoPor, status);
  await registrar(
    ctx,
    `conta_pagar.${decisao}`,
    'conta_pagar',
    id,
    { status: c.status },
    { status, comentario },
  );
  return obter(ctx.tx, id);
}

export const handlersContasPagar: Handlers = {
  async contasPagarListar(ctx) {
    const { status, cursor, limite } = ctx.query;
    const linhas = await buscar(
      ctx.tx,
      and(
        status && eq(contasAPagar.status, status),
        await depoisDe(ctx.tx, contasAPagar, contasAPagar.vencimento, cursor),
      ),
      limite + 1,
    );
    return paginar(linhas, limite);
  },

  async contaPagarObter(ctx) {
    return obter(ctx.tx, ctx.params.id);
  },

  async contaPagarCriar(ctx) {
    const { anexoArquivoId, enviarParaAprovacao, ...dados } = ctx.corpo;
    await exigirFornecedor(ctx.tx, dados.fornecedorId);
    await exigirPlano(ctx.tx, dados.planoContaId, 'despesa');
    await exigirArquivo(ctx.tx, anexoArquivoId, 'anexoArquivoId');
    const [c] = await ctx.tx
      .insert(contasAPagar)
      .values({
        ...dados,
        condominioId: ctx.condominio.id,
        anexoId: anexoArquivoId ?? null,
        status: enviarParaAprovacao ? 'aguardando_aprovacao' : 'rascunho',
        aprovacoesNecessarias: await aprovacoesExigidas(
          ctx,
          dados.valorCentavos,
          enviarParaAprovacao,
        ),
        criadoPor: ctx.usuario.id,
        criadoEm: ctx.agora,
      })
      .returning({ id: contasAPagar.id });
    const { linhaDigitavel: _, ...paraAuditoria } = ctx.corpo;
    await registrar(ctx, 'conta_pagar.criada', 'conta_pagar', c!.id, null, paraAuditoria);
    if (enviarParaAprovacao) await avisarContaParaAprovar(ctx, c!.id);
    return obter(ctx.tx, c!.id);
  },

  async contaPagarEnviar(ctx) {
    const c = await travar(ctx.tx, ctx.params.id);
    if (c.status !== 'rascunho')
      throw falha('estado_invalido', 'Só um rascunho pode ser enviado para aprovação.');
    const aprovacoesNecessarias = await aprovacoesExigidas(ctx, c.valorCentavos, true);
    await ctx.tx
      .update(contasAPagar)
      .set({ status: 'aguardando_aprovacao', aprovacoesNecessarias })
      .where(eq(contasAPagar.id, c.id));
    await registrar(ctx, 'conta_pagar.enviada', 'conta_pagar', c.id, null, {
      aprovacoesNecessarias,
    });
    await avisarContaParaAprovar(ctx, c.id);
    return obter(ctx.tx, c.id);
  },

  async contaPagarAprovar(ctx) {
    return decidir(ctx, ctx.params.id, 'aprovada', ctx.corpo.comentario);
  },

  async contaPagarReprovar(ctx) {
    if (!ctx.corpo.comentario)
      throw falha('validacao', 'Explique o motivo da reprovação.', {
        comentario: 'Campo obrigatório.',
      });
    return decidir(ctx, ctx.params.id, 'reprovada', ctx.corpo.comentario);
  },

  async contaPagarRegistrarPagamento(ctx) {
    const { pagoEm, contaFinanceiraId, comprovanteArquivoId } = ctx.corpo;
    const c = await travar(ctx.tx, ctx.params.id);
    if (c.status === 'paga')
      throw falha('estado_invalido', 'O pagamento desta conta já foi registrado.');
    if (c.status !== 'aprovada')
      throw falha('estado_invalido', 'Só uma conta aprovada pode ser paga.');
    await exigirConta(ctx.tx, contaFinanceiraId);
    await exigirArquivo(ctx.tx, comprovanteArquivoId, 'comprovanteArquivoId');
    const [l] = await lancar(
      ctx.tx,
      ctx.condominio.id,
      [
        {
          contaFinanceiraId,
          planoContaId: c.planoContaId,
          tipo: 'despesa',
          valorCentavos: c.valorCentavos,
          data: pagoEm,
          competencia: competenciaDoDia(c.vencimento),
          historico: c.descricao,
          fornecedorId: c.fornecedorId,
          // A nota já fica na conta a pagar; sem comprovante, ela é o documento do lançamento.
          documentoId: comprovanteArquivoId ?? c.anexoId,
          criadoPor: ctx.usuario.id,
        },
      ],
      ctx.agora,
    );
    await ctx.tx
      .update(contasAPagar)
      .set({ status: 'paga', pagoEm, contaFinanceiraId, lancamentoId: l!.id })
      .where(eq(contasAPagar.id, c.id));
    await registrar(ctx, 'conta_pagar.paga', 'conta_pagar', c.id, null, {
      ...ctx.corpo,
      lancamentoId: l!.id,
      valorCentavos: c.valorCentavos,
    });
    return obter(ctx.tx, c.id);
  },

  async contaPagarCancelar(ctx) {
    const c = await travar(ctx.tx, ctx.params.id);
    if (!['rascunho', 'aguardando_aprovacao', 'aprovada'].includes(c.status))
      throw falha('estado_invalido', 'Esta conta não pode mais ser cancelada.');
    await ctx.tx.update(contasAPagar).set({ status: 'cancelada' }).where(eq(contasAPagar.id, c.id));
    await registrar(
      ctx,
      'conta_pagar.cancelada',
      'conta_pagar',
      c.id,
      { status: c.status },
      { status: 'cancelada' },
    );
    return obter(ctx.tx, c.id);
  },
};
