/**
 * Cadastro e configurações do condomínio, painel da gestão, transição, economia e auditoria
 * (PRD §5.2, §6.1, §16).
 */
import { and, asc, count, desc, eq, gte, inArray, lt, lte, sql, type SQL } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { PLANO_CONTAS_PADRAO } from '@kondify/db/seed';
import {
  LEITURA_FINANCEIRA,
  competenciaDoDia,
  diaEmSaoPaulo,
  somarDias,
  type Dia as DiaTexto,
} from '@kondify/shared';
import { ConfiguracoesCondominio, Dia, Uuid } from '@kondify/shared/api';
import { comErroDoBanco, falha } from '../../http/erros.js';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import { auditar } from '../../servicos/auditoria.js';
import { emailConfirmado } from '../../servicos/cadastro.js';
import {
  criarCursor,
  lerCursor,
  registrar,
  ultimoVencimentoEmAtraso,
} from '../../servicos/condominio.js';
import { aplicarConfiguracoes } from '../../servicos/condominioConfiguracoes.js';
import { CHECKLIST_TRANSICAO, DOCUMENTOS_POR_BANCO } from '../../servicos/condominioTransicao.js';

const {
  assembleias,
  assinaturasSaas,
  auditoria,
  cobrancas,
  competencias,
  condominios,
  conexoesBancarias,
  contasAPagar,
  contasFinanceiras,
  documentos,
  faturasSaas,
  itensManutencao,
  lancamentos,
  membros,
  planoContas,
  remessasCnab,
  usuarios,
} = schema;

type Condominio = typeof condominios.$inferSelect;

function respostaCondominio(c: Condominio): SaidaHandler<'condominioObter'> {
  return {
    id: c.id,
    cnpj: c.cnpj,
    razaoSocial: c.razaoSocial,
    nomeFantasia: c.nomeFantasia,
    tipo: c.tipo as SaidaHandler<'condominioObter'>['tipo'],
    endereco: c.endereco as SaidaHandler<'condominioObter'>['endereco'],
    configuracoes: ConfiguracoesCondominio.parse(c.configuracoes),
    statusAssinatura: c.statusAssinatura as SaidaHandler<'condominioObter'>['statusAssinatura'],
    convencaoDocumentoId: c.convencaoDocumentoId,
    regimentoDocumentoId: c.regimentoDocumentoId,
    criadoEm: c.criadoEm.toISOString(),
  };
}

async function obterCondominio(tx: Transacao, id: string): Promise<Condominio> {
  const [c] = await tx.select().from(condominios).where(eq(condominios.id, id));
  if (!c) throw falha('nao_encontrado');
  return c;
}

/** O documento precisa ser deste condomínio (a FK não passa pelo RLS) e da pasta certa. */
async function conferirDocumento(
  tx: Transacao,
  id: string | null | undefined,
  pasta: 'convencao' | 'regimento',
) {
  if (!id) return;
  const [d] = await tx
    .select({ id: documentos.id })
    .from(documentos)
    .where(and(eq(documentos.id, id), eq(documentos.pasta, pasta)));
  if (d) return;
  const erro = 'Escolha um documento da pasta correspondente.';
  throw falha('validacao', erro, { [`${pasta}DocumentoId`]: erro });
}

/** Soma em centavos: o bigint do Postgres chega como texto. */
const soma = (valor: SQL) => sql<number>`coalesce(sum(${valor}), 0)`.mapWith(Number);

const EM_ABERTO = ['emitida', 'registrada', 'vencida'];
/** Cobranças que contam como emitidas pelo condomínio (sem rascunho, cancelada, acordo ou cedida). */
const COBRADAS = [...EM_ABERTO, 'paga', 'paga_em_atraso'];

/** Meses completos entre dois dias 'AAAA-MM-DD'. */
function mesesCompletos(de: DiaTexto, ate: DiaTexto): number {
  const [a1, m1, d1] = de.split('-').map(Number) as [number, number, number];
  const [a2, m2, d2] = ate.split('-').map(Number) as [number, number, number];
  return Math.max(0, (a2 - a1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0));
}

async function montarTransicao(tx: Transacao, condominioId: string) {
  const c = await obterCondominio(tx, condominioId);
  const feitos = c.transicao as Record<string, unknown>;
  return {
    checklist: CHECKLIST_TRANSICAO.map(([chave, titulo]) => ({
      chave,
      titulo,
      feito: feitos[chave] === true,
    })),
    documentosPorBanco: DOCUMENTOS_POR_BANCO,
  };
}

/** Dia do filtro da auditoria (início do dia em São Paulo). */
function inicioDoDia(texto: string, campo: string, somar = 0): SQL {
  const r = Dia.safeParse(texto);
  if (!r.success) throw falha('validacao', 'Data inválida.', { [campo]: 'Use AAAA-MM-DD.' });
  return sql`(${somarDias(r.data, somar)}::date::timestamp at time zone 'America/Sao_Paulo')`;
}

export const handlersCadastro: Handlers = {
  async condominioCriar(ctx) {
    const { diaVencimento, confirmouRequisitosAssembleia, ...dados } = ctx.corpo;
    return ctx.plataforma(async (tx) => {
      if (!(await emailConfirmado(tx, ctx.usuario.id)))
        throw falha(
          'proibido',
          'Confirme seu e-mail antes de cadastrar o condomínio: na tela de login, use "Esqueci minha senha" e crie uma senha pelo link que enviarmos.',
        );
      const [c] = await comErroDoBanco(
        tx
          .insert(condominios)
          .values({
            ...dados,
            configuracoes: ConfiguracoesCondominio.parse({ cobranca: { diaVencimento } }),
            requisitosAssembleiaEm: confirmouRequisitosAssembleia ? ctx.agora : null,
            criadoEm: ctx.agora,
          })
          .returning(),
        { '23505': 'Este CNPJ já está cadastrado no Kondify.' },
      );
      const condominioId = c!.id;
      await tx
        .insert(membros)
        .values({ condominioId, usuarioId: ctx.usuario.id, papel: 'sindico' });
      const grupos = new Map<string, string>();
      for (const filhas of [false, true]) {
        const linhas = PLANO_CONTAS_PADRAO.filter(([codigo]) => codigo.includes('.') === filhas);
        const criadas = await tx
          .insert(planoContas)
          .values(
            linhas.map(([codigo, nome, natureza]) => ({
              condominioId,
              codigo,
              nome,
              natureza,
              paiId: grupos.get(codigo.split('.')[0]!) ?? null,
              padrao: true,
            })),
          )
          .returning({ id: planoContas.id, codigo: planoContas.codigo });
        for (const g of criadas) grupos.set(g.codigo, g.id);
      }
      await auditar(
        tx,
        {
          condominioId,
          usuarioId: ctx.usuario.id,
          acao: 'condominio.criado',
          entidade: 'condominio',
          entidadeId: condominioId,
          depois: { ...dados, diaVencimento, confirmouRequisitosAssembleia },
          origem: ctx.origem,
        },
        ctx.agora,
      );
      return respostaCondominio(c!);
    });
  },

  async condominioObter(ctx) {
    const r = respostaCondominio(await obterCondominio(ctx.tx, ctx.condominio.id));
    if (ctx.condominio.papeis.some((p) => LEITURA_FINANCEIRA.includes(p))) return r;
    // Morador e porteiro (PRD §3): só a IA é real. O contrato pede o objeto inteiro, então o
    // resto vai com os padrões, nunca com os valores do condomínio.
    const { ia } = r.configuracoes;
    return { ...r, configuracoes: ConfiguracoesCondominio.parse({ ia }) };
  },

  async condominioAtualizar(ctx) {
    const { configuracoes, ...dados } = ctx.corpo;
    // Trava a linha: duas mudanças simultâneas em seções diferentes não se sobrescrevem.
    const [antes] = await ctx.tx
      .select()
      .from(condominios)
      .where(eq(condominios.id, ctx.condominio.id))
      .for('no key update');
    if (!antes) throw falha('nao_encontrado');
    if (!Object.keys(ctx.corpo).length) return respostaCondominio(antes);
    await conferirDocumento(ctx.tx, dados.convencaoDocumentoId, 'convencao');
    await conferirDocumento(ctx.tx, dados.regimentoDocumentoId, 'regimento');
    const [depois] = await ctx.tx
      .update(condominios)
      .set({
        ...dados,
        ...(configuracoes
          ? { configuracoes: aplicarConfiguracoes(antes.configuracoes, configuracoes) }
          : {}),
        atualizadoEm: ctx.agora,
      })
      .where(eq(condominios.id, antes.id))
      .returning();
    await registrar(
      ctx,
      'condominio.atualizado',
      'condominio',
      antes.id,
      respostaCondominio(antes),
      respostaCondominio(depois!),
    );
    return respostaCondominio(depois!);
  },

  async painelGestao(ctx) {
    const { tx } = ctx;
    const hoje = diaEmSaoPaulo(ctx.agora);
    const mes = competenciaDoDia(hoje);
    const limite = ultimoVencimentoEmAtraso(hoje);

    const saldos = await tx
      .select({
        contaId: contasFinanceiras.id,
        nome: contasFinanceiras.nome,
        // O estorno é um lançamento do tipo oposto, então a soma já o desconta.
        saldoCentavos: soma(
          sql`case when ${lancamentos.tipo} = 'receita' then ${lancamentos.valorCentavos} else -${lancamentos.valorCentavos} end`,
        ),
      })
      .from(contasFinanceiras)
      .leftJoin(lancamentos, eq(lancamentos.contaFinanceiraId, contasFinanceiras.id))
      .where(eq(contasFinanceiras.ativa, true))
      .groupBy(contasFinanceiras.id)
      .orderBy(asc(contasFinanceiras.nome));

    const emAtraso = sql`${inArray(cobrancas.status, EM_ABERTO)} and ${lte(cobrancas.vencimento, limite)}`;
    // Percentual: parte em atraso do que venceu nos últimos 12 meses.
    const recente = gte(cobrancas.vencimento, somarDias(hoje, -365));
    const [atraso] = await tx
      .select({
        valor: soma(sql`case when ${emAtraso} then ${cobrancas.valorCentavos} end`),
        recente: soma(
          sql`case when ${emAtraso} and ${recente} then ${cobrancas.valorCentavos} end`,
        ),
        base: soma(sql`case when ${recente} then ${cobrancas.valorCentavos} end`),
      })
      .from(cobrancas)
      .where(
        and(
          inArray(cobrancas.status, COBRADAS),
          eq(cobrancas.cedida, false),
          lte(cobrancas.vencimento, limite),
        ),
      );

    const [arrecadacao] = await tx
      .select({
        realizadoCentavos: soma(sql`${cobrancas.valorPagoCentavos}`),
        previstoCentavos: soma(sql`${cobrancas.valorCentavos}`),
      })
      .from(cobrancas)
      .where(
        and(
          eq(cobrancas.competencia, mes),
          inArray(cobrancas.status, COBRADAS),
          eq(cobrancas.cedida, false),
        ),
      );

    const [aprovar] = await tx
      .select({ n: count() })
      .from(contasAPagar)
      .where(eq(contasAPagar.status, 'aguardando_aprovacao'));
    const [abertas] = await tx
      .select({ n: count() })
      .from(assembleias)
      .where(inArray(assembleias.status, ['aberta', 'em_votacao']));
    const proximasManutencoes = await tx
      .select({
        id: itensManutencao.id,
        titulo: itensManutencao.titulo,
        vencimento: itensManutencao.proximoVencimento,
      })
      .from(itensManutencao)
      .where(
        and(
          eq(itensManutencao.ativo, true),
          lte(itensManutencao.proximoVencimento, somarDias(hoje, 30)),
        ),
      )
      .orderBy(asc(itensManutencao.proximoVencimento), asc(itensManutencao.id))
      .limit(5);

    const [conexoes] = await tx
      .select({ n: count() })
      .from(conexoesBancarias)
      .where(eq(conexoesBancarias.status, 'erro'));
    const [remessas] = await tx
      .select({ n: count() })
      .from(remessasCnab)
      .where(eq(remessasCnab.status, 'rejeitada'));
    const [meses] = await tx
      .select({ n: count() })
      .from(competencias)
      .where(and(eq(competencias.status, 'aberta'), lt(competencias.mes, mes)));
    const alertas: { tipo: string; mensagem: string }[] = [];
    if (conexoes!.n)
      alertas.push({
        tipo: 'credencial_bancaria',
        mensagem: 'Há conexão bancária com erro. Confira as credenciais.',
      });
    if (remessas!.n)
      alertas.push({ tipo: 'remessa_rejeitada', mensagem: 'O banco rejeitou uma remessa.' });
    if (meses!.n)
      alertas.push({ tipo: 'mes_aberto', mensagem: 'Há mês anterior ainda aberto para fechar.' });

    return {
      saldos,
      inadimplencia: {
        valorCentavos: atraso!.valor,
        percentual: atraso!.base ? Math.round((atraso!.recente * 10_000) / atraso!.base) / 100 : 0,
      },
      arrecadacao: arrecadacao!,
      despesasAAprovar: aprovar!.n,
      proximasManutencoes,
      assembleiasAbertas: abertas!.n,
      alertas,
    };
  },

  async transicaoObter(ctx) {
    return montarTransicao(ctx.tx, ctx.condominio.id);
  },

  async transicaoAtualizar(ctx) {
    const { chave, feito } = ctx.corpo;
    if (!CHECKLIST_TRANSICAO.some(([c]) => c === chave))
      throw falha('validacao', 'Item do checklist inválido.', { chave: 'Item inválido.' });
    await ctx.tx
      .update(condominios)
      .set({
        transicao: sql`${condominios.transicao} || jsonb_build_object(${chave}::text, ${feito}::boolean)`,
        atualizadoEm: ctx.agora,
      })
      .where(eq(condominios.id, ctx.condominio.id));
    await registrar(ctx, 'transicao.atualizada', 'condominio', ctx.condominio.id, null, {
      item: chave,
      feito,
    });
    return montarTransicao(ctx.tx, ctx.condominio.id);
  },

  async economiaObter(ctx) {
    const c = await obterCondominio(ctx.tx, ctx.condominio.id);
    const antiga = ConfiguracoesCondominio.parse(c.configuracoes).economia
      .custoAdministradoraMensalCentavos;
    const [assinatura] = await ctx.tx
      .select({ valor: assinaturasSaas.valorCentavos })
      .from(assinaturasSaas);
    // Custo real: o que já foi faturado, não o preço de hoje vezes os meses (o piloto é grátis).
    const [faturado] = await ctx.tx
      .select({ total: soma(sql`${faturasSaas.valorCentavos}`) })
      .from(faturasSaas)
      .where(inArray(faturasSaas.status, ['pendente', 'paga', 'vencida']));
    const meses = mesesCompletos(diaEmSaoPaulo(c.criadoEm), diaEmSaoPaulo(ctx.agora));
    return {
      custoAdministradoraMensalCentavos: antiga,
      custoKondifyMensalCentavos: assinatura?.valor ?? 0,
      economiaAcumuladaCentavos: antiga * meses - faturado!.total,
      meses,
    };
  },

  async auditoriaListar(ctx) {
    const { entidade, usuarioId, de, ate, cursor, limite } = ctx.query;
    const filtros: SQL[] = [];
    if (entidade) filtros.push(eq(auditoria.entidade, entidade));
    if (usuarioId) filtros.push(eq(auditoria.usuarioId, usuarioId));
    if (de) filtros.push(sql`${auditoria.em} >= ${inicioDoDia(de, 'de')}`);
    if (ate) filtros.push(sql`${auditoria.em} < ${inicioDoDia(ate, 'ate', 1)}`);
    // A posição vem do banco: o Date do JavaScript perderia os microssegundos de `em`.
    if (cursor)
      filtros.push(
        sql`(${auditoria.em}, ${auditoria.id}) < (
          select a.em, a.id from auditoria a where a.id = ${lerCursor(Uuid, cursor)}::uuid)`,
      );
    const linhas = await ctx.tx
      .select({
        id: auditoria.id,
        usuarioNome: usuarios.nome,
        acao: auditoria.acao,
        entidade: auditoria.entidade,
        entidadeId: auditoria.entidadeId,
        antes: auditoria.antes,
        depois: auditoria.depois,
        ip: auditoria.ip,
        porta: auditoria.porta,
        em: auditoria.em,
      })
      .from(auditoria)
      .leftJoin(usuarios, eq(usuarios.id, auditoria.usuarioId))
      .where(and(...filtros))
      .orderBy(desc(auditoria.em), desc(auditoria.id))
      .limit(limite + 1);
    const pagina = linhas.slice(0, limite);
    return {
      itens: pagina.map((l) => ({
        ...l,
        antes: l.antes as Record<string, unknown> | null,
        depois: l.depois as Record<string, unknown> | null,
        em: l.em.toISOString(),
      })),
      proximoCursor: linhas.length > limite ? criarCursor(pagina.at(-1)!.id) : null,
    };
  },
};
