/**
 * Cobranças (PRD §7.2 a §7.4, §7.7, §7.10). Não depende do Fastify: o worker também usa. Toda
 * função roda numa transação de `comCondominio`.
 *
 * Segunda via: a cobrança antiga é cancelada e a nova leva os mesmos itens mais um item de
 * encargos com `referenciaId` = cobrança ORIGINAL. Se a nova também atrasar, os encargos partem do
 * principal e do vencimento originais: nunca há multa sobre multa.
 */
import { and, asc, desc, eq, inArray, isNull, ne, sql, type SQL } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import {
  TIPOS_ITEM_COBRANCA,
  acordoQuebrado,
  aplicarPontosBase,
  calcularEncargos,
  competenciaDoDia,
  diaEmSaoPaulo,
  formatarCompetencia,
  formatarDia,
  formatarReais,
  fracoesSomamUm,
  proximoDiaUtil,
  ratearIgual,
  ratearPorFracao,
  ratearPorPesos,
  segundaVia,
  somarCentavos,
  somarDias,
  somarMeses,
  vencimentoNaCompetencia,
  type Centavos,
  type Competencia,
  type Dia,
  type RegrasAtraso,
} from '@kondify/shared';
import type { ConfiguracoesCondominio } from '@kondify/shared/api';
import { falha } from './erros.js';
import { auditar, type Origem } from './auditoria.js';
import {
  cancelarNoBanco,
  conexaoAtiva,
  exigirBancoAlteravel,
  registrarNoBanco,
  type Ambiente,
} from './financeiroBanco.js';
import {
  comRegra,
  exigirDataPassada,
  lancar,
  lerConfiguracoes,
  planosPadrao,
  travarFinanceiro,
  ultimoMesFechado,
} from './financeiroBase.js';
import { rotuloUnidade } from './unidades.js';

const {
  acordos,
  blocos,
  cobrancaItens,
  cobrancas,
  conciliacaoPendencias,
  garantidoras,
  leiturasConsumo,
  multas,
  rateioParcelas,
  rateiosExtras,
  reservas,
  unidades,
} = schema;

export type Cobranca = typeof cobrancas.$inferSelect;
type Item = typeof cobrancaItens.$inferSelect;
type NovoItem = Pick<Item, 'tipo' | 'descricao' | 'valorCentavos'> & { referenciaId?: string };
type ConfigCobranca = ConfiguracoesCondominio['cobranca'];

/** Quem pediu a operação, para a auditoria (`usuarioId` nulo = worker). */
export interface Autor {
  usuarioId: string | null;
  origem?: Origem;
}

/** Emitida e ainda não paga, cancelada, cedida ou trocada por acordo. */
export const STATUS_ABERTOS = ['emitida', 'registrada', 'vencida'];
export const estaAberta = (c: Cobranca) => STATUS_ABERTOS.includes(c.status);

/** Evita passar do limite de parâmetros do Postgres em condomínios grandes. */
async function emLotes<T, R>(lista: T[], fn: (lote: T[]) => Promise<R[]>): Promise<R[]> {
  const saida: R[] = [];
  for (let i = 0; i < lista.length; i += 1000) saida.push(...(await fn(lista.slice(i, i + 1000))));
  return saida;
}

/* ------------------------------------------------------------ atraso e valor */

/** Último vencimento já em atraso em `hoje` (fim de semana e feriado passam ao dia útil). */
export function limiteEmAtraso(hoje: Dia): Dia {
  let d = somarDias(hoje, -1);
  while (proximoDiaUtil(d) >= hoje) d = somarDias(d, -1);
  return d;
}

/** "vencida" é calculada na leitura, sem depender do worker. */
export function statusAtual(c: Cobranca, hoje: Dia): string {
  return estaAberta(c) && c.vencimento <= limiteEmAtraso(hoje) ? 'vencida' : c.status;
}

export interface Detalhe {
  cobranca: Cobranca;
  unidadeRotulo: string;
  itens: Item[];
  /** Só na segunda via: dívida original, base dos encargos. */
  original: { id: string; principalCentavos: Centavos; vencimento: Dia } | null;
}

export async function detalhar(tx: Transacao, lista: Cobranca[]): Promise<Detalhe[]> {
  const ids = lista.map((c) => c.id);
  const itens = await emLotes(ids, (lote) =>
    tx.select().from(cobrancaItens).where(inArray(cobrancaItens.cobrancaId, lote)),
  );
  const ordem = (i: Item) => TIPOS_ITEM_COBRANCA.indexOf(i.tipo as never);
  itens.sort((a, b) => ordem(a) - ordem(b) || a.descricao.localeCompare(b.descricao));
  const porCobranca = new Map<string, Item[]>(ids.map((id) => [id, []]));
  for (const i of itens) porCobranca.get(i.cobrancaId)!.push(i);
  const encargosDe = (id: string) =>
    porCobranca.get(id)?.find((i) => i.tipo === 'encargos' && i.referenciaId);

  const idsOriginais = ids.flatMap((id) => encargosDe(id)?.referenciaId ?? []);
  const originais = new Map(
    (
      await emLotes(idsOriginais, (lote) =>
        tx
          .select({ id: cobrancas.id, vencimento: cobrancas.vencimento })
          .from(cobrancas)
          .where(inArray(cobrancas.id, lote)),
      )
    ).map((o) => [o.id, o.vencimento]),
  );
  const rotulos = new Map(
    (
      await emLotes([...new Set(lista.map((c) => c.unidadeId))], (lote) =>
        tx
          .select({ id: unidades.id, numero: unidades.numero, bloco: blocos.nome })
          .from(unidades)
          .leftJoin(blocos, eq(blocos.id, unidades.blocoId))
          .where(inArray(unidades.id, lote)),
      )
    ).map((u) => [u.id, rotuloUnidade(u.bloco, u.numero)]),
  );

  return lista.map((cobranca) => {
    const doItem = porCobranca.get(cobranca.id) ?? [];
    const encargos = encargosDe(cobranca.id);
    const vencimento = encargos && originais.get(encargos.referenciaId!);
    return {
      cobranca,
      unidadeRotulo: rotulos.get(cobranca.unidadeId) ?? '',
      itens: doItem,
      original:
        encargos && vencimento
          ? {
              id: encargos.referenciaId!,
              principalCentavos: cobranca.valorCentavos - encargos.valorCentavos,
              vencimento,
            }
          : null,
    };
  });
}

export async function buscarCobrancas(
  tx: Transacao,
  filtro: SQL | undefined,
  limite?: number,
): Promise<Detalhe[]> {
  const consulta = tx
    .select()
    .from(cobrancas)
    .where(filtro)
    .orderBy(desc(cobrancas.vencimento), desc(cobrancas.id));
  return detalhar(tx, await (limite === undefined ? consulta : consulta.limit(limite)));
}

/** Filtro por status com a mesma regra de `statusAtual`. */
export function filtroStatus(status: string, hoje: Dia): SQL {
  const atrasada = sql`(${inArray(cobrancas.status, STATUS_ABERTOS)} and ${cobrancas.vencimento} <= ${limiteEmAtraso(hoje)})`;
  if (status === 'vencida') return sql`(${cobrancas.status} = 'vencida' or ${atrasada})`;
  return sql`(${cobrancas.status} = ${status} and not ${atrasada})`;
}

const vencimentoOriginal = (d: Detalhe) => d.original?.vencimento ?? d.cobranca.vencimento;

/** Principal e vencimento de onde partem os encargos. */
export const baseDaDivida = (d: Detalhe) => ({
  valorCentavos: d.original?.principalCentavos ?? d.cobranca.valorCentavos,
  vencimento: vencimentoOriginal(d),
});

type Regras = Pick<
  Cobranca,
  'multaPontosBase' | 'jurosMensalPontosBase' | 'descontoPontualidadePontosBase'
>;

/** Regras de atraso que valem para a cobrança: as gravadas na emissão ou, sem elas, as atuais. */
export function regrasDa(c: Regras, cfg: ConfigCobranca) {
  return {
    multaPontosBase: c.multaPontosBase ?? cfg.multaPontosBase,
    jurosMensalPontosBase: c.jurosMensalPontosBase ?? cfg.jurosMensalPontosBase,
    descontoPontualidadePontosBase:
      c.descontoPontualidadePontosBase ?? cfg.descontoPontualidadePontosBase,
  };
}

/** Só multa e juros: o que entra nos encargos de uma dívida já vencida. */
export function regrasAtraso(c: Regras, cfg: ConfigCobranca): RegrasAtraso {
  const { multaPontosBase, jurosMensalPontosBase } = regrasDa(c, cfg);
  return { multaPontosBase, jurosMensalPontosBase };
}

/** Valor devido no dia do pagamento. */
export function valorDevido(
  d: Detalhe,
  dia: Dia,
  cfg: ConfigCobranca,
): { totalCentavos: Centavos; emAtraso: boolean } {
  // Dentro do prazo, a segunda via vale o que foi emitido (já com os encargos).
  if (d.original && dia <= proximoDiaUtil(d.cobranca.vencimento))
    return { totalCentavos: d.cobranca.valorCentavos, emAtraso: true };
  const regras = regrasDa(d.cobranca, cfg);
  const c = d.cobranca;
  // Boleto que ainda pode ser pago: o ativo e o importado (o encerrado guarda conexão sem provedor).
  const comBoleto = !!c.nossoNumero && !(c.conexaoId && !c.provedor);
  return comRegra(() =>
    calcularEncargos({
      ...baseDaDivida(d),
      ...regras,
      pagamento: dia,
      // Sem desconto na parcela de acordo (já negociada) e com boleto: o boleto vai ao banco pelo
      // valor cheio, e quem o paga em dia não pode virar divergência.
      descontoPontualidadePontosBase:
        c.origemAcordoId || comBoleto ? 0 : regras.descontoPontualidadePontosBase,
    }),
  );
}

/**
 * Multa e juros que vão ao banco com o boleto. A segunda via com encargos e o saldo de um acordo
 * quebrado já trazem a dívida atualizada: o banco não cobra de novo (nunca multa sobre multa).
 */
export async function encargosDoBoleto(
  tx: Transacao,
  lista: Cobranca[],
  cfg: ConfigCobranca,
): Promise<Map<string, RegrasAtraso>> {
  const ids = lista.map((c) => c.id);
  const acordosIds = [...new Set(lista.flatMap((c) => c.origemAcordoId ?? []))];
  const comEncargos = new Set(
    (
      await emLotes(ids, (lote) =>
        tx
          .select({ id: cobrancaItens.cobrancaId })
          .from(cobrancaItens)
          .where(and(inArray(cobrancaItens.cobrancaId, lote), eq(cobrancaItens.tipo, 'encargos'))),
      )
    ).map((i) => i.id),
  );
  const quebrados = new Set(
    (
      await emLotes(acordosIds, (lote) =>
        tx
          .select({ id: acordos.id })
          .from(acordos)
          .where(and(inArray(acordos.id, lote), eq(acordos.status, 'quebrado'))),
      )
    ).map((a) => a.id),
  );
  const zero = { multaPontosBase: 0, jurosMensalPontosBase: 0 };
  return new Map(
    lista.map((c) => [
      c.id,
      comEncargos.has(c.id) || quebrados.has(c.origemAcordoId ?? '') ? zero : regrasAtraso(c, cfg),
    ]),
  );
}

/**
 * Em atraso pelo vencimento ORIGINAL: pedir segunda via não tira ninguém da inadimplência. O saldo
 * de um acordo quebrado e as originais de um acordo cancelado já entram como `vencida`.
 */
export const dividaEmAtraso = (d: Detalhe, hoje: Dia) =>
  d.cobranca.status === 'vencida' || vencimentoOriginal(d) <= limiteEmAtraso(hoje);

/** Dívidas em aberto e em atraso na data (PRD §5.2). */
export async function dividasEmAtraso(
  tx: Transacao,
  condominioId: string,
  hoje: Dia,
  unidadeId?: string,
): Promise<Detalhe[]> {
  const abertas = await buscarCobrancas(
    tx,
    and(
      eq(cobrancas.condominioId, condominioId),
      inArray(cobrancas.status, STATUS_ABERTOS),
      unidadeId ? eq(cobrancas.unidadeId, unidadeId) : undefined,
    ),
  );
  return abertas.filter((d) => dividaEmAtraso(d, hoje));
}

/* ---------------------------------------------------------- travas e estados */

/** Bloqueia as cobranças (sempre na ordem do id, para não haver deadlock) e devolve o estado atual. */
export function travarCobrancas(tx: Transacao, ids: string[]): Promise<Cobranca[]> {
  return tx
    .select()
    .from(cobrancas)
    .where(inArray(cobrancas.id, ids))
    .orderBy(asc(cobrancas.id))
    .for('update');
}

export async function travarCobranca(tx: Transacao, id: string): Promise<Cobranca> {
  const [c] = await travarCobrancas(tx, [id]);
  if (!c) throw falha('nao_encontrado');
  return c;
}

/** Desfaz a baixa (os lançamentos são estornados por quem chama). Só mexe nesta cobrança. */
export async function reabrirCobranca(tx: Transacao, c: Cobranca): Promise<void> {
  if (c.status !== 'paga' && c.status !== 'paga_em_atraso') return;
  // Boleto de banco real já liquidado não volta a ser pagável: fica encerrado (sem linha, número
  // guardado) e o motivo pede a segunda via. O simulado aceita pagar de novo.
  const liquidado = !!c.provedor && c.provedor !== 'simulado' && !!c.nossoNumero;
  await tx
    .update(cobrancas)
    .set({
      status: c.nossoNumero && !liquidado ? 'registrada' : 'emitida',
      pagoEm: null,
      valorPagoCentavos: null,
      ...(liquidado && {
        provedor: null,
        linhaDigitavel: null,
        codigoBarras: null,
        pixCopiaCola: null,
        urlPdf: null,
        erroRegistro:
          'O boleto anterior já foi pago no banco: emita a segunda via para gerar outro.',
      }),
    })
    .where(eq(cobrancas.id, c.id));
  if (c.origemAcordoId)
    await tx
      .update(acordos)
      .set({ status: 'vigente' })
      .where(and(eq(acordos.id, c.origemAcordoId), eq(acordos.status, 'quitado')));
}

/* ---------------------------------------------------------- geração do mês */

/** A unidade está cedida à garantidora no vencimento da cobrança (PRD §7.10). */
const CEDIDA = sql<boolean>`exists (
  select 1 from ${garantidoras} g
   where g.unidade_id = ${cobrancas.unidadeId}
     and g.inicio <= ${cobrancas.vencimento}
     and (g.fim is null or g.fim >= ${cobrancas.vencimento}))`;

/** Cobranças que formam o mês (têm taxa ordinária). As avulsas e as de acordo não contam. */
export function cobrancasDoMes(
  tx: Transacao,
  condominioId: string,
  competencia: Competencia,
  opcoes: { comCanceladas?: boolean; unidadeId?: string } = {},
): Promise<Cobranca[]> {
  return tx
    .select()
    .from(cobrancas)
    .where(
      and(
        eq(cobrancas.condominioId, condominioId),
        eq(cobrancas.competencia, competencia),
        opcoes.comCanceladas ? undefined : ne(cobrancas.status, 'cancelada'),
        opcoes.unidadeId ? eq(cobrancas.unidadeId, opcoes.unidadeId) : undefined,
        sql`exists (select 1 from ${cobrancaItens} i where i.cobranca_id = ${cobrancas.id} and i.tipo = 'ordinaria')`,
      ),
    );
}

export async function exigirMesNaoGerado(
  tx: Transacao,
  condominioId: string,
  competencia: Competencia,
): Promise<void> {
  if ((await cobrancasDoMes(tx, condominioId, competencia)).length)
    throw falha(
      'conflito',
      `As cobranças de ${formatarCompetencia(competencia)} já foram geradas. Cancele os rascunhos para gerar de novo ou use outra competência.`,
    );
}

/**
 * Gera o rascunho da competência (PRD §7.2) com todas as unidades de uma vez, para o total cobrado
 * ser sempre o total rateado. Idempotente: se o mês já tem cobranças, devolve as existentes.
 */
export async function gerarCompetencia(
  tx: Transacao,
  condominioId: string,
  pedido: { competencia: Competencia; vencimento?: Dia },
  agora: Date,
  autor: Autor,
): Promise<{ ids: string[]; criadas: boolean }> {
  const { competencia } = pedido;
  await travarFinanceiro(tx, condominioId, 'exclusiva');
  const existentes = await cobrancasDoMes(tx, condominioId, competencia);
  if (existentes.length) return { ids: existentes.map((c) => c.id), criadas: false };

  const fechado = await ultimoMesFechado(tx, condominioId);
  if (fechado && competencia <= fechado) throw falha('mes_fechado');
  const { cobranca: cfg } = await lerConfiguracoes(tx, condominioId);
  const vencimento = pedido.vencimento ?? vencimentoNaCompetencia(competencia, cfg.diaVencimento);
  if (vencimento < diaEmSaoPaulo(agora))
    throw falha('validacao', 'O vencimento já passou. Informe outra data.', {
      vencimento: 'Informe uma data a partir de hoje.',
    });
  if (cfg.criterioOrdinaria === 'tipo_unidade')
    throw falha(
      'conflito',
      'A taxa por tipo de unidade ainda não está disponível. Nas configurações, escolha fração ideal ou valor igual.',
    );

  const lista = await tx
    .select({ id: unidades.id, fracao: unidades.fracaoIdeal })
    .from(unidades)
    .leftJoin(blocos, eq(blocos.id, unidades.blocoId))
    .where(eq(unidades.condominioId, condominioId))
    .orderBy(asc(blocos.ordem), asc(unidades.numero), asc(unidades.id));
  if (!lista.length) throw falha('conflito', 'Cadastre as unidades antes de gerar as cobranças.');
  const fracoes = lista.map((u) => u.fracao);
  const ratear = (total: Centavos, criterio: string) => {
    if (criterio === 'igual') return ratearIgual(total, lista.length);
    if (!fracoesSomamUm(fracoes)) throw falha('fracoes_invalidas');
    return comRegra(() => ratearPorFracao(total, fracoes));
  };

  const itens = new Map<string, NovoItem[]>(lista.map((u) => [u.id, []]));
  const distribuir = (
    total: Centavos,
    criterio: string,
    item: Omit<NovoItem, 'valorCentavos'>,
    manterZero = false,
  ) =>
    ratear(total, criterio).forEach((valorCentavos, i) => {
      if (valorCentavos || manterZero) itens.get(lista[i]!.id)!.push({ ...item, valorCentavos });
    });

  // O item ordinário entra até zerado: é ele que marca a cobrança como a do mês.
  const ordinaria = cfg.valorOrdinariaMensal;
  distribuir(
    ordinaria,
    cfg.criterioOrdinaria,
    { tipo: 'ordinaria', descricao: 'Taxa ordinária' },
    true,
  );
  distribuir(aplicarPontosBase(ordinaria, cfg.fundoReservaPontosBase), cfg.criterioOrdinaria, {
    tipo: 'fundo_reserva',
    descricao: 'Fundo de reserva',
  });

  const parcelas = await tx
    .select({ p: rateioParcelas, r: rateiosExtras })
    .from(rateioParcelas)
    .innerJoin(rateiosExtras, eq(rateiosExtras.id, rateioParcelas.rateioId))
    .where(
      and(
        eq(rateioParcelas.condominioId, condominioId),
        eq(rateioParcelas.competencia, competencia),
        inArray(rateiosExtras.status, ['ativo', 'concluido']),
      ),
    )
    .orderBy(asc(rateioParcelas.id));
  for (const { p, r } of parcelas)
    distribuir(p.valorCentavos, r.criterio, {
      tipo: 'rateio_extra',
      descricao: `${r.descricao} (${p.numero}/${r.parcelas})`,
      referenciaId: p.id,
    });

  const leituras = await tx
    .select()
    .from(leiturasConsumo)
    .where(
      and(
        eq(leiturasConsumo.condominioId, condominioId),
        eq(leiturasConsumo.competencia, competencia),
      ),
    );
  for (const l of leituras)
    if (l.valorCentavos)
      itens.get(l.unidadeId)?.push({
        tipo: l.tipo === 'agua' ? 'consumo_agua' : 'consumo_gas',
        descricao: l.tipo === 'agua' ? 'Consumo de água' : 'Consumo de gás',
        valorCentavos: l.valorCentavos,
        referenciaId: l.id,
      });

  // Rateio e consumo de uma cobrança emitida e depois cancelada, sem outra cobrança da unidade que
  // os cobre (segunda via, por exemplo), voltam aqui. Rascunho cancelado não: o mês é refeito.
  const devolvidos = await tx
    .selectDistinctOn([cobrancas.unidadeId, cobrancaItens.tipo, cobrancaItens.referenciaId], {
      unidadeId: cobrancas.unidadeId,
      tipo: cobrancaItens.tipo,
      descricao: cobrancaItens.descricao,
      valorCentavos: cobrancaItens.valorCentavos,
      referenciaId: cobrancaItens.referenciaId,
    })
    .from(cobrancaItens)
    .innerJoin(cobrancas, eq(cobrancas.id, cobrancaItens.cobrancaId))
    .where(
      and(
        eq(cobrancas.condominioId, condominioId),
        eq(cobrancas.status, 'cancelada'),
        sql`${cobrancas.emitidaEm} is not null`,
        inArray(cobrancaItens.tipo, ['rateio_extra', 'consumo_agua', 'consumo_gas']),
        sql`${cobrancaItens.referenciaId} is not null`,
        sql`not exists (
          select 1 from ${cobrancaItens} i2 join ${cobrancas} c2 on c2.id = i2.cobranca_id
           where c2.unidade_id = ${cobrancas.unidadeId} and c2.status <> 'cancelada'
             and i2.tipo = ${cobrancaItens.tipo} and i2.referencia_id = ${cobrancaItens.referenciaId})`,
      ),
    )
    .orderBy(cobrancas.unidadeId, cobrancaItens.tipo, cobrancaItens.referenciaId);
  // O mês refeito já redistribui as parcelas e leituras dele.
  const nesteMes = new Set([...parcelas.map(({ p }) => p.id), ...leituras.map((l) => l.id)]);
  for (const { unidadeId, referenciaId, ...item } of devolvidos)
    if (!nesteMes.has(referenciaId!))
      itens.get(unidadeId)?.push({ ...item, referenciaId: referenciaId! });

  const taxas = await tx
    .select()
    .from(reservas)
    .where(
      and(
        eq(reservas.condominioId, condominioId),
        eq(reservas.status, 'aprovada'),
        isNull(reservas.cobrancaId),
        sql`${reservas.taxaCentavos} > 0`,
      ),
    )
    .orderBy(asc(reservas.id))
    .for('update');
  for (const r of taxas)
    itens.get(r.unidadeId)?.push({
      tipo: 'reserva',
      descricao: `Reserva de área comum em ${formatarDia(diaEmSaoPaulo(r.inicio))}`,
      valorCentavos: r.taxaCentavos,
      referenciaId: r.id,
    });

  const penalidades = await tx
    .select()
    .from(multas)
    .where(
      and(
        eq(multas.condominioId, condominioId),
        eq(multas.tipo, 'multa'),
        eq(multas.status, 'mantida'),
        isNull(multas.cobrancaId),
        sql`${multas.valorCentavos} > 0`,
      ),
    )
    .orderBy(asc(multas.id))
    .for('update');
  for (const m of penalidades)
    itens.get(m.unidadeId)?.push({
      tipo: 'multa_regimental',
      descricao: `Multa regimental (${m.artigoRegimento})`.slice(0, 200),
      valorCentavos: m.valorCentavos,
      referenciaId: m.id,
    });

  const novas = lista
    .map((u) => ({
      unidadeId: u.id,
      valorCentavos: somarCentavos(itens.get(u.id)!.map((i) => i.valorCentavos)),
    }))
    .filter((c) => c.valorCentavos > 0)
    .map((c) => ({ ...c, condominioId, competencia, vencimento, criadoEm: agora }));
  if (!novas.length)
    throw falha('conflito', 'Nada a cobrar: defina o valor mensal da taxa nas configurações.');

  const criadas = await emLotes(novas, (lote) =>
    tx
      .insert(cobrancas)
      .values(lote)
      .returning({ id: cobrancas.id, unidadeId: cobrancas.unidadeId }),
  );
  await emLotes(
    criadas.flatMap((c) =>
      itens.get(c.unidadeId)!.map((i) => ({ ...i, condominioId, cobrancaId: c.id })),
    ),
    (lote) => tx.insert(cobrancaItens).values(lote).returning({ id: cobrancaItens.id }),
  );
  const ids = criadas.map((c) => c.id);
  await emLotes(ids, (lote) =>
    tx
      .update(cobrancas)
      .set({ cedida: CEDIDA })
      .where(inArray(cobrancas.id, lote))
      .returning({ id: cobrancas.id }),
  );

  const daUnidade = new Map(criadas.map((c) => [c.unidadeId, c.id]));
  for (const r of taxas)
    await tx
      .update(reservas)
      .set({ cobrancaId: daUnidade.get(r.unidadeId)! })
      .where(eq(reservas.id, r.id));
  for (const m of penalidades)
    await tx
      .update(multas)
      .set({ cobrancaId: daUnidade.get(m.unidadeId)!, status: 'lancada' })
      .where(eq(multas.id, m.id));
  const concluidos = parcelas.filter(({ p, r }) => p.numero === r.parcelas).map(({ r }) => r.id);
  if (concluidos.length)
    await tx
      .update(rateiosExtras)
      .set({ status: 'concluido' })
      .where(inArray(rateiosExtras.id, concluidos));

  await auditar(
    tx,
    {
      ...autor,
      condominioId,
      acao: 'cobrancas.geradas',
      entidade: 'competencia',
      depois: {
        competencia,
        vencimento,
        quantidade: novas.length,
        totalCentavos: somarCentavos(novas.map((c) => c.valorCentavos)),
      },
    },
    agora,
  );
  return { ids, criadas: true };
}

/**
 * Emite rascunhos e os registra no banco. Só quem ainda é rascunho muda, então repetir não emite
 * de novo. Unidade com crédito cedido fica `cedida`: quem cobra é a garantidora.
 */
export async function emitirCobrancas(
  tx: Transacao,
  condominioId: string,
  ids: string[],
  agora: Date,
  ambiente: Ambiente,
  autor: Autor,
): Promise<string[]> {
  const emitidas = await emLotes(ids, (lote) =>
    tx
      .update(cobrancas)
      .set({
        status: sql`case when ${CEDIDA} then 'cedida' else 'emitida' end`,
        cedida: CEDIDA,
        emitidaEm: agora,
      })
      .where(
        and(
          eq(cobrancas.condominioId, condominioId),
          eq(cobrancas.status, 'rascunho'),
          inArray(cobrancas.id, lote),
        ),
      )
      .returning(),
  );
  if (!emitidas.length) return [];
  if (emitidas.some((c) => c.vencimento < diaEmSaoPaulo(agora)))
    throw falha(
      'conflito',
      'Há cobranças com vencimento no passado. Altere o vencimento antes de aprovar.',
    );
  // As regras de atraso do dia da emissão passam a ser as da cobrança.
  const { cobranca: cfg } = await lerConfiguracoes(tx, condominioId);
  await emLotes(
    emitidas.map((c) => c.id),
    (lote) =>
      tx
        .update(cobrancas)
        .set({
          multaPontosBase: cfg.multaPontosBase,
          jurosMensalPontosBase: cfg.jurosMensalPontosBase,
          descontoPontualidadePontosBase: cfg.descontoPontualidadePontosBase,
        })
        .where(and(inArray(cobrancas.id, lote), isNull(cobrancas.multaPontosBase)))
        .returning({ id: cobrancas.id }),
  );
  await registrarNoBanco(
    tx,
    emitidas.filter((c) => c.status === 'emitida'),
    await conexaoAtiva(tx, condominioId),
    agora,
    ambiente,
  );
  await auditar(
    tx,
    {
      ...autor,
      condominioId,
      acao: 'cobrancas.emitidas',
      entidade: 'competencia',
      depois: {
        competencias: [...new Set(emitidas.map((c) => c.competencia))],
        quantidade: emitidas.length,
        totalCentavos: somarCentavos(emitidas.map((c) => c.valorCentavos)),
      },
    },
    agora,
  );
  return emitidas.map((c) => c.id);
}

/**
 * Geração mensal chamada pelo worker todo dia (PRD §7.4), uma transação de `comCondominio` por
 * condomínio. Gera quando `agora` está entre "dias de antecedência" e o vencimento, o que recupera
 * dias em que o worker ficou parado. Devolve null se não há nada a fazer.
 *
 * Um mês que já teve cobranças, mesmo todas canceladas, nunca é refeito sozinho: refazer é decisão
 * do síndico. Regra violada (frações, configuração) lança `ErroHttp` com mensagem em português.
 */
export async function gerarCobrancasMensais(
  tx: Transacao,
  condominioId: string,
  agora: Date,
  ambiente: Ambiente,
): Promise<{ competencia: Competencia; quantidade: number; emitidas: number } | null> {
  await travarFinanceiro(tx, condominioId, 'exclusiva');
  const { cobranca: cfg } = await lerConfiguracoes(tx, condominioId);
  const hoje = diaEmSaoPaulo(agora);
  const atual = competenciaDoDia(hoje);
  const competencia = [atual, somarMeses(atual, 1)].find((c) => {
    const vencimento = vencimentoNaCompetencia(c, cfg.diaVencimento);
    return somarDias(vencimento, -cfg.diasAntecedenciaGeracao) <= hoje && hoje <= vencimento;
  });
  if (!competencia) return null;
  const jaHouve = await cobrancasDoMes(tx, condominioId, competencia, { comCanceladas: true });
  if (jaHouve.length) return null;

  const autor = { usuarioId: null };
  const { ids } = await gerarCompetencia(tx, condominioId, { competencia }, agora, autor);
  const emitidas = cfg.aprovacaoAutomatica
    ? await emitirCobrancas(tx, condominioId, ids, agora, ambiente, autor)
    : [];
  return { competencia, quantidade: ids.length, emitidas: emitidas.length };
}

/* --------------------------------------------------------------- segunda via */

/**
 * Cancela a cobrança e cria outra igual, com a nova data e, se houver, os encargos. A nova só vai ao
 * banco depois que ele confirmar o cancelamento do boleto anterior.
 */
export async function substituirCobranca(
  tx: Transacao,
  d: Detalhe,
  novo: { vencimento: Dia; totalCentavos: Centavos },
  agora: Date,
  ambiente: Ambiente,
): Promise<string> {
  const { cobranca: c } = d;
  const { condominioId } = c;
  const base = baseDaDivida(d);
  exigirBancoAlteravel(c, ambiente);
  await tx
    .update(cobrancas)
    .set({ status: 'cancelada', canceladaEm: agora })
    .where(eq(cobrancas.id, c.id));
  const [nova] = await tx
    .insert(cobrancas)
    .values({
      condominioId,
      unidadeId: c.unidadeId,
      competencia: c.competencia,
      vencimento: novo.vencimento,
      valorCentavos: novo.totalCentavos,
      status: 'emitida',
      origemAcordoId: c.origemAcordoId,
      multaPontosBase: c.multaPontosBase,
      jurosMensalPontosBase: c.jurosMensalPontosBase,
      // Com encargos já está em atraso: desconto de pontualidade não cabe (e travaria o boleto).
      descontoPontualidadePontosBase:
        novo.totalCentavos !== base.valorCentavos ? 0 : c.descontoPontualidadePontosBase,
      emitidaEm: agora,
      criadoEm: agora,
    })
    .returning();
  const itens: NovoItem[] = d.itens
    .filter((i) => !(i.tipo === 'encargos' && i.referenciaId))
    .map((i) => ({ ...i, referenciaId: i.referenciaId ?? undefined }));
  if (novo.totalCentavos !== base.valorCentavos)
    itens.push({
      tipo: 'encargos',
      descricao: `Encargos de atraso desde ${formatarDia(base.vencimento)}`,
      valorCentavos: novo.totalCentavos - base.valorCentavos,
      referenciaId: d.original?.id ?? c.id,
    });
  await tx.insert(cobrancaItens).values(
    itens.map(({ tipo, descricao, valorCentavos, referenciaId }) => ({
      tipo,
      descricao,
      valorCentavos,
      referenciaId,
      condominioId,
      cobrancaId: nova!.id,
    })),
  );
  await tx.update(reservas).set({ cobrancaId: nova!.id }).where(eq(reservas.cobrancaId, c.id));
  await tx.update(multas).set({ cobrancaId: nova!.id }).where(eq(multas.cobrancaId, c.id));
  await cancelarNoBanco(tx, [c], [nova!], agora);
  const conexao =
    c.provedor === 'simulado'
      ? { id: c.conexaoId, provedor: c.provedor }
      : await conexaoAtiva(tx, condominioId);
  await registrarNoBanco(tx, [nova!], conexao, agora, ambiente);
  return nova!.id;
}

/** Troca a cobrança por outra com encargos até a nova data. Devolve o id da que vale. */
export async function emitirSegundaVia(
  tx: Transacao,
  condominioId: string,
  id: string,
  novoVencimento: Dia,
  agora: Date,
  ambiente: Ambiente,
): Promise<string> {
  const c = await travarCobranca(tx, id);
  if (!estaAberta(c))
    throw falha('estado_invalido', 'A segunda via só existe para cobrança em aberto.');
  if (novoVencimento < diaEmSaoPaulo(agora))
    throw falha('validacao', 'A nova data não pode estar no passado.', {
      novoVencimento: 'Informe uma data a partir de hoje.',
    });
  // O boleto atual ainda vale na data pedida, pelo mesmo valor. Com o boleto encerrado no banco
  // (cancelado ou já liquidado), sempre sai outro.
  const encerrado = !!c.nossoNumero && !c.provedor && !!c.conexaoId;
  if (novoVencimento <= proximoDiaUtil(c.vencimento) && !encerrado) return c.id;

  const [d] = await detalhar(tx, [c]);
  const { cobranca: cfg } = await lerConfiguracoes(tx, condominioId);
  const base = baseDaDivida(d!);
  const { totalCentavos } = comRegra(() => segundaVia(base, novoVencimento, regrasAtraso(c, cfg)));
  return substituirCobranca(tx, d!, { vencimento: novoVencimento, totalCentavos }, agora, ambiente);
}

/* --------------------------------------------------------------------- baixa */

export interface Pagamento {
  cobrancaId: string;
  pagoEm: Dia;
  valorPagoCentavos: Centavos;
  contaFinanceiraId: string;
  /** `banco`: webhook, consulta ou retorno. O que não puder ser baixado vira pendência. */
  origem: 'manual' | 'banco';
  comprovanteId?: string | null;
  eventoBancarioId?: string | null;
  usuarioId: string | null;
}

export type ResultadoBaixa = 'baixada' | 'ja_baixada' | 'pendencia';

/** Conta padrão de receita por tipo de item (o rateio extra usa a conta dele). */
const CODIGO_POR_ITEM: Record<string, string> = {
  ordinaria: '1.1',
  parcela_acordo: '1.1',
  fundo_reserva: '1.2',
  rateio_extra: '1.3',
  multa_regimental: '1.4',
  encargos: '1.4',
  reserva: '1.5',
  consumo_agua: '1.6',
  consumo_gas: '1.6',
  outro: '1',
};

/**
 * Divide o valor pago pelas contas do plano, sem perder centavo: o principal na proporção dos
 * itens e o que passar dele em multas e juros.
 */
async function ratearRecebimento(
  tx: Transacao,
  d: Detalhe,
  valorPago: Centavos,
): Promise<[planoContaId: string, valor: Centavos][]> {
  const { condominioId, valorCentavos } = d.cobranca;
  const positivos = d.itens.filter((i) => i.valorCentavos > 0);
  const codigo = (i: Item) => CODIGO_POR_ITEM[i.tipo]!;
  const planos = await planosPadrao(tx, condominioId, [
    ...new Set(['1.1', '1.4', ...positivos.map(codigo)]),
  ]);
  const idsParcela = positivos.flatMap((i) =>
    i.tipo === 'rateio_extra' && i.referenciaId ? [i.referenciaId] : [],
  );
  const dosRateios = new Map(
    idsParcela.length
      ? (
          await tx
            .select({ id: rateioParcelas.id, plano: rateiosExtras.planoContaId })
            .from(rateioParcelas)
            .innerJoin(rateiosExtras, eq(rateiosExtras.id, rateioParcelas.rateioId))
            .where(inArray(rateioParcelas.id, idsParcela))
        ).map((r) => [r.id, r.plano])
      : [],
  );
  const pesos = new Map<string, bigint>();
  for (const i of positivos) {
    const plano = dosRateios.get(i.referenciaId ?? '') ?? planos.get(codigo(i))!;
    pesos.set(plano, (pesos.get(plano) ?? 0n) + BigInt(i.valorCentavos));
  }
  if (!pesos.size) pesos.set(planos.get('1.1')!, 1n);

  const principal = Math.min(valorPago, valorCentavos);
  const partes = ratearPorPesos(principal, [...pesos.values()]);
  const porPlano = new Map([...pesos.keys()].map((plano, i) => [plano, partes[i]!]));
  const excedente = planos.get('1.4')!;
  porPlano.set(excedente, (porPlano.get(excedente) ?? 0) + valorPago - principal);
  return [...porPlano].filter(([, valor]) => valor > 0);
}

/**
 * Única porta de baixa (manual e, na A7, webhook, consulta e retorno). O valor é conferido com o
 * devido na data: diferença vira pendência crítica, nunca baixa silenciosa (PRD §7.4). Depois que
 * alguém justifica essa pendência, repetir a baixa com a mesma data e o mesmo valor é aceito.
 *
 * Idempotente: a linha fica travada e o mesmo pagamento de novo devolve `ja_baixada`.
 */
export async function baixarCobranca(
  tx: Transacao,
  condominioId: string,
  p: Pagamento,
  agora: Date,
): Promise<ResultadoBaixa> {
  exigirDataPassada([p.pagoEm], agora);
  const c = await travarCobranca(tx, p.cobrancaId);
  const pago = `pagamento de ${formatarReais(p.valorPagoCentavos)} em ${formatarDia(p.pagoEm)}`;

  /** Uma pendência por pagamento. Devolve a situação dela. */
  const pendencia = async (tipo: 'valor_divergente' | 'evento_sem_cobranca', descricao: string) => {
    const [ja] = await tx
      .select({ status: conciliacaoPendencias.status })
      .from(conciliacaoPendencias)
      .where(
        and(
          eq(conciliacaoPendencias.cobrancaId, c.id),
          eq(conciliacaoPendencias.tipo, tipo),
          eq(conciliacaoPendencias.descricao, descricao),
        ),
      )
      .limit(1);
    if (ja) return ja.status;
    await tx.insert(conciliacaoPendencias).values({
      condominioId,
      tipo,
      criticidade: 'critica',
      descricao,
      valorCentavos: p.valorPagoCentavos,
      cobrancaId: c.id,
      eventoBancarioId: p.eventoBancarioId ?? null,
      criadoEm: agora,
    });
    return 'aberta';
  };

  if (!estaAberta(c)) {
    const repetido = c.pagoEm === p.pagoEm && c.valorPagoCentavos === p.valorPagoCentavos;
    if (p.origem === 'manual')
      throw falha(
        'estado_invalido',
        repetido ? 'Esta baixa já foi registrada.' : 'Esta cobrança não está em aberto.',
      );
    if (repetido) return 'ja_baixada';
    await pendencia(
      'evento_sem_cobranca',
      `O banco informou ${pago}, mas a cobrança não estava em aberto.`,
    );
    return 'pendencia';
  }
  const fechado = await ultimoMesFechado(tx, condominioId);
  if (fechado && competenciaDoDia(p.pagoEm) <= fechado) {
    if (p.origem === 'manual') throw falha('mes_fechado');
    await pendencia('evento_sem_cobranca', `O banco informou ${pago}, num mês já fechado.`);
    return 'pendencia';
  }

  const [d] = await detalhar(tx, [c]);
  const { cobranca: cfg } = await lerConfiguracoes(tx, condominioId);
  const devido = valorDevido(d!, p.pagoEm, cfg);
  if (devido.totalCentavos !== p.valorPagoCentavos) {
    const situacao = await pendencia(
      'valor_divergente',
      `Valor diferente do devido: ${pago}; devido ${formatarReais(devido.totalCentavos)}.`,
    );
    if (situacao !== 'justificada') return 'pendencia';
  }

  await lancar(
    tx,
    condominioId,
    (await ratearRecebimento(tx, d!, p.valorPagoCentavos)).map(([planoContaId, valorCentavos]) => ({
      contaFinanceiraId: p.contaFinanceiraId,
      planoContaId,
      tipo: 'receita',
      valorCentavos,
      data: p.pagoEm,
      competencia: c.competencia,
      historico: `Recebimento da cobrança ${formatarCompetencia(c.competencia)} · ${d!.unidadeRotulo}`,
      documentoId: p.comprovanteId ?? null,
      cobrancaId: c.id,
      criadoPor: p.usuarioId,
    })),
    agora,
  );
  await tx
    .update(cobrancas)
    .set({
      status: devido.emAtraso ? 'paga_em_atraso' : 'paga',
      pagoEm: p.pagoEm,
      valorPagoCentavos: p.valorPagoCentavos,
    })
    .where(eq(cobrancas.id, c.id));
  if (c.origemAcordoId) await quitarSeCompleto(tx, c.origemAcordoId);
  return 'baixada';
}

/* ------------------------------------------------------------------- acordos */

const PARCELA_ABERTA = inArray(cobrancas.status, STATUS_ABERTOS);

async function quitarSeCompleto(tx: Transacao, acordoId: string): Promise<void> {
  // A trava faz a última de duas baixas simultâneas enxergar a outra.
  await tx.select({ id: acordos.id }).from(acordos).where(eq(acordos.id, acordoId)).for('update');
  const abertas = await tx
    .select({ id: cobrancas.id })
    .from(cobrancas)
    .where(and(eq(cobrancas.origemAcordoId, acordoId), PARCELA_ABERTA))
    .limit(1);
  if (!abertas.length)
    await tx
      .update(acordos)
      .set({ status: 'quitado' })
      // O saldo de um acordo quebrado também pode ser pago até o fim.
      .where(and(eq(acordos.id, acordoId), inArray(acordos.status, ['vigente', 'quebrado'])));
}

/**
 * Quebra dos acordos com parcela vencida há mais de 30 dias (PRD §7.7), para o worker chamar todo
 * dia. O saldo remanescente (parcelas em aberto) fica vencido: as atrasadas mantêm a própria data
 * e as futuras passam a vencer hoje. As originais seguem `em_acordo`: nada é cobrado duas vezes.
 */
export async function quebrarAcordos(
  tx: Transacao,
  condominioId: string,
  agora: Date,
): Promise<string[]> {
  const hoje = diaEmSaoPaulo(agora);
  const vigentes = await tx
    .select({ id: acordos.id })
    .from(acordos)
    .where(and(eq(acordos.condominioId, condominioId), eq(acordos.status, 'vigente')));
  const quebrados: string[] = [];
  for (const { id } of vigentes) {
    const parcelas = await tx
      .select()
      .from(cobrancas)
      .where(and(eq(cobrancas.origemAcordoId, id), PARCELA_ABERTA))
      .orderBy(asc(cobrancas.id))
      .for('update');
    const detalhes = await detalhar(tx, parcelas);
    const situacao = detalhes.map((d) => ({ vencimento: vencimentoOriginal(d), paga: false }));
    if (!acordoQuebrado(situacao, hoje)) continue;
    const [mudou] = await tx
      .update(acordos)
      .set({ status: 'quebrado', quebradoEm: agora })
      .where(and(eq(acordos.id, id), eq(acordos.status, 'vigente')))
      .returning({ id: acordos.id });
    if (!mudou) continue;
    const ids = parcelas.map((c) => c.id);
    await tx
      .update(cobrancas)
      .set({
        status: 'vencida',
        vencimento: sql`least(${cobrancas.vencimento}, ${hoje}::date)`,
        erroRegistro: 'Acordo quebrado: emita a segunda via para gerar um boleto atualizado.',
      })
      .where(inArray(cobrancas.id, ids));
    await auditar(
      tx,
      {
        condominioId,
        usuarioId: null,
        acao: 'acordo.quebrado',
        entidade: 'acordo',
        entidadeId: id,
        depois: {
          parcelas: ids.length,
          saldoCentavos: somarCentavos(parcelas.map((c) => c.valorCentavos)),
        },
      },
      agora,
    );
    quebrados.push(id);
  }
  return quebrados;
}
