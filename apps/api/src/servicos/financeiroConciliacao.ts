/**
 * Conciliação do extrato OFX com os lançamentos (PRD §7.8, §8.5). Cada transação do extrato fica
 * guardada com os lançamentos que a explicam, e cada lançamento explica no máximo uma transação.
 * Tudo é serializado pela trava da conta financeira, sempre obtida antes das pendências.
 */
import { randomUUID } from 'node:crypto';
import { and, between, eq, inArray, sql } from 'drizzle-orm';
import { ErroBancario, lerOfx, type ExtratoOfx, type TransacaoOfx } from '@kondify/bancos';
import { schema, type Transacao } from '@kondify/db';
import {
  diasEntre,
  formatarDia,
  formatarReais,
  somarCentavos,
  somarDias,
  type Centavos,
  type Dia,
} from '@kondify/shared';
import { falha } from '../http/erros.js';
import { VIGENTE, type Lancamento } from './financeiroBase.js';

const { conciliacaoPendencias, contasFinanceiras, extratosImportados, lancamentos } = schema;

const PROFUNDIDADE_MAXIMA = 50;

/**
 * Lê o OFX sem deixar um arquivo malicioso travar a API: no `lerOfx`, comentário aberto e tags
 * aninhadas sem fim custam tempo quadrático (200 KB levavam 13 s). A conferência é linear e usa
 * o MESMO texto e a mesma regra de tags do leitor; senão, daria para enganá-la.
 */
export function lerExtrato(conteudo: Uint8Array): ExtratoOfx {
  const cabecalho = new TextDecoder('latin1').decode(conteudo.subarray(0, 600));
  const win1252 = /CHARSET:\s*1252|encoding="(?:windows-1252|ISO-8859-1)"/i.test(cabecalho);
  const texto = new TextDecoder(win1252 ? 'windows-1252' : 'utf-8').decode(conteudo);
  const recusado = () => falha('validacao', 'O arquivo OFX está malformado.');
  if (texto.includes('<!--')) throw recusado();
  const pilha: string[] = [];
  const corpo = texto.slice(Math.max(0, texto.search(/<OFX>/i)));
  for (const [, fecha, tag, valor] of corpo.matchAll(/<(\/?)([A-Za-z0-9._]+)>([^<]*)/g)) {
    const nome = tag!.toUpperCase();
    if (fecha) {
      const i = pilha.lastIndexOf(nome);
      if (i >= 0) pilha.length = i;
    } else if (!valor!.trim() && pilha.push(nome) > PROFUNDIDADE_MAXIMA) throw recusado();
  }
  try {
    return lerOfx(texto);
  } catch (e) {
    if (e instanceof ErroBancario) throw falha('validacao', e.message);
    throw e;
  }
}

/** Diferença máxima entre a data do lançamento e a do banco. */
const TOLERANCIA_DIAS = 3;

/** Transação guardada em `extratos_importados.transacoes`. */
interface TransacaoGuardada extends TransacaoOfx {
  lancamentoIds: string[];
  pendenciaId: string | null;
}

/** Lançamentos que aparecem como uma linha só no banco (a baixa de uma cobrança tem vários). */
interface Movimento {
  ids: string[];
  data: Dia;
  valor: Centavos;
}

function agrupar(linhas: Lancamento[]): Movimento[] {
  const grupos = new Map<string, Movimento>();
  for (const l of linhas) {
    const chave = l.cobrancaId ?? l.id;
    const valor = l.tipo === 'receita' ? l.valorCentavos : -l.valorCentavos;
    const g = grupos.get(chave);
    if (!g) grupos.set(chave, { ids: [l.id], data: l.data, valor });
    else {
      g.ids.push(l.id);
      g.valor = somarCentavos([g.valor, valor]);
    }
  }
  return [...grupos.values()];
}

export async function travarConta(tx: Transacao, contaId: string): Promise<void> {
  await tx
    .select({ id: contasFinanceiras.id })
    .from(contasFinanceiras)
    .where(eq(contasFinanceiras.id, contaId))
    .for('no key update');
}

/** O que já foi importado nesta conta: chaves das transações e lançamentos já conciliados. */
async function jaImportado(tx: Transacao, contaId: string) {
  const linhas = await tx
    .select({
      chave: sql<string>`t ->> 'idDeduplicacao'`,
      ids: sql<string[]>`t -> 'lancamentoIds'`,
    })
    .from(sql`${extratosImportados}, jsonb_array_elements(${extratosImportados.transacoes}) t`)
    .where(eq(extratosImportados.contaFinanceiraId, contaId));
  return {
    chaves: new Set(linhas.map((l) => l.chave)),
    conciliados: new Set(linhas.flatMap((l) => l.ids)),
  };
}

const descricaoDe = (t: TransacaoOfx) =>
  `Extrato de ${formatarDia(t.data)}: ${t.descricao || t.tipo} (${formatarReais(t.valorCentavos)})`.slice(
    0,
    500,
  );

function novaPendencia(
  condominioId: string,
  extratoId: string,
  t: TransacaoGuardada,
  agora: Date,
): typeof conciliacaoPendencias.$inferInsert {
  return {
    id: t.pendenciaId!,
    condominioId,
    tipo: 'extrato_sem_lancamento',
    criticidade: 'critica',
    descricao: descricaoDe(t),
    valorCentavos: t.valorCentavos,
    extratoId,
    criadoEm: agora,
  };
}

/** Fecha os avisos de "lançamento sem extrato" dos lançamentos que acabaram de ser conciliados. */
async function resolverSemExtrato(
  tx: Transacao,
  ids: string[],
  usuarioId: string,
  agora: Date,
): Promise<void> {
  if (!ids.length) return;
  await tx
    .update(conciliacaoPendencias)
    .set({ status: 'resolvida', resolvidaPor: usuarioId, resolvidaEm: agora })
    .where(
      and(
        inArray(conciliacaoPendencias.lancamentoId, ids),
        eq(conciliacaoPendencias.tipo, 'lancamento_sem_extrato'),
        eq(conciliacaoPendencias.status, 'aberta'),
      ),
    );
}

export async function importarExtrato(
  tx: Transacao,
  condominioId: string,
  e: { contaId: string; arquivoId: string; extrato: ExtratoOfx; usuarioId: string },
  agora: Date,
) {
  await travarConta(tx, e.contaId);
  const { chaves, conciliados } = await jaImportado(tx, e.contaId);

  // Há bancos que repetem o FITID: a 2ª transação igual do arquivo ganha "#2" em vez de sumir.
  const vezes = new Map<string, number>();
  const novas: TransacaoGuardada[] = [];
  for (const t of e.extrato.transacoes) {
    const n = (vezes.get(t.idDeduplicacao) ?? 0) + 1;
    vezes.set(t.idDeduplicacao, n);
    const idDeduplicacao = n === 1 ? t.idDeduplicacao : `${t.idDeduplicacao}#${n}`;
    if (t.valorCentavos !== 0 && !chaves.has(idDeduplicacao))
      novas.push({ ...t, idDeduplicacao, lancamentoIds: [], pendenciaId: null });
  }

  const datas = e.extrato.transacoes.map((t) => t.data).sort();
  const inicio = e.extrato.inicio ?? datas[0] ?? null;
  const fim = e.extrato.fim ?? datas.at(-1) ?? null;
  const limites = [...datas, ...(inicio && fim ? [inicio, fim] : [])].sort();
  const livres = limites.length
    ? agrupar(
        await tx
          .select()
          .from(lancamentos)
          .where(
            and(
              eq(lancamentos.contaFinanceiraId, e.contaId),
              between(
                lancamentos.data,
                somarDias(limites[0]!, -TOLERANCIA_DIAS),
                somarDias(limites.at(-1)!, TOLERANCIA_DIAS),
              ),
              VIGENTE,
            ),
          )
          .orderBy(lancamentos.data, lancamentos.id),
      ).filter((m) => !m.ids.some((id) => conciliados.has(id)))
    : [];

  // Primeiro as datas iguais, depois as mais próximas. Cada movimento é usado uma vez.
  for (let dias = 0; dias <= TOLERANCIA_DIAS; dias++)
    for (const t of novas) {
      if (t.lancamentoIds.length) continue;
      const i = livres.findIndex(
        (m) => m.valor === t.valorCentavos && Math.abs(diasEntre(m.data, t.data)) === dias,
      );
      if (i >= 0) t.lancamentoIds = livres.splice(i, 1)[0]!.ids;
    }
  const semLancamento = novas.filter((t) => !t.lancamentoIds.length);
  for (const t of semLancamento) t.pendenciaId = randomUUID();

  const [x] = await tx
    .insert(extratosImportados)
    .values({
      condominioId,
      contaFinanceiraId: e.contaId,
      arquivoId: e.arquivoId,
      periodoInicio: inicio,
      periodoFim: fim,
      transacoes: novas,
      status: semLancamento.length ? 'importado' : 'conciliado',
      criadoEm: agora,
    })
    .returning({ id: extratosImportados.id });
  const extratoId = x!.id;
  await resolverSemExtrato(
    tx,
    novas.flatMap((t) => t.lancamentoIds),
    e.usuarioId,
    agora,
  );

  const noPeriodo = livres.filter((m) => inicio && fim && m.data >= inicio && m.data <= fim);
  const avisados = new Set(
    (
      await tx
        .select({ id: conciliacaoPendencias.lancamentoId })
        .from(conciliacaoPendencias)
        .where(eq(conciliacaoPendencias.tipo, 'lancamento_sem_extrato'))
    ).map((p) => p.id),
  );
  const pendencias = [
    ...semLancamento.map((t) => novaPendencia(condominioId, extratoId, t, agora)),
    ...noPeriodo
      .filter((m) => !m.ids.some((id) => avisados.has(id)))
      .map((m) => ({
        condominioId,
        tipo: 'lancamento_sem_extrato',
        criticidade: 'media',
        descricao: `Lançamento de ${formatarDia(m.data)} (${formatarReais(m.valor)}) não aparece no extrato.`,
        valorCentavos: m.valor,
        lancamentoId: m.ids[0]!,
        criadoEm: agora,
      })),
  ];
  for (let i = 0; i < pendencias.length; i += 1000)
    await tx.insert(conciliacaoPendencias).values(pendencias.slice(i, i + 1000));
  return {
    extratoId,
    transacoes: novas.length,
    conciliadas: novas.length - semLancamento.length,
    pendencias: pendencias.length,
  };
}

/** Liga a transação da pendência a um lançamento já feito, só se o valor for exatamente o mesmo. */
export async function vincularLancamento(
  tx: Transacao,
  pendencia: typeof conciliacaoPendencias.$inferSelect,
  extrato: typeof extratosImportados.$inferSelect,
  lancamentoId: string,
  usuarioId: string,
  agora: Date,
): Promise<void> {
  const invalido = (erro: string) => falha('validacao', erro, { lancamentoId: erro });
  const naConta = and(eq(lancamentos.contaFinanceiraId, extrato.contaFinanceiraId), VIGENTE);
  const [l] = await tx
    .select()
    .from(lancamentos)
    .where(and(eq(lancamentos.id, lancamentoId), naConta));
  if (!l) throw invalido('Escolha um lançamento desta conta que não tenha sido estornado.');
  const linhas = l.cobrancaId
    ? await tx
        .select()
        .from(lancamentos)
        .where(and(eq(lancamentos.cobrancaId, l.cobrancaId), naConta))
    : [l];
  const [movimento] = agrupar(linhas);
  if (movimento!.valor !== pendencia.valorCentavos)
    throw invalido(
      `O valor do lançamento (${formatarReais(movimento!.valor)}) é diferente do extrato.`,
    );
  const { conciliados } = await jaImportado(tx, extrato.contaFinanceiraId);
  if (movimento!.ids.some((id) => conciliados.has(id)))
    throw falha('conflito', 'Este lançamento já está conciliado com outra transação.');
  await tx
    .update(extratosImportados)
    .set({
      transacoes: (extrato.transacoes as TransacaoGuardada[]).map((t) =>
        t.pendenciaId === pendencia.id ? { ...t, lancamentoIds: movimento!.ids } : t,
      ),
    })
    .where(eq(extratosImportados.id, extrato.id));
  await resolverSemExtrato(tx, movimento!.ids, usuarioId, agora);
}

/**
 * Estornar um lançamento conciliado deixa a transação do banco sem explicação: ela volta a ser
 * pendência, para o mês não fechar com o dinheiro do extrato fora dos livros.
 */
export async function desconciliar(
  tx: Transacao,
  condominioId: string,
  estornados: Lancamento[],
  agora: Date,
): Promise<void> {
  const ids = new Set(estornados.map((l) => l.id));
  const contas = [...new Set(estornados.map((l) => l.contaFinanceiraId))].sort();
  for (const contaId of contas) {
    await travarConta(tx, contaId);
    const extratos = await tx
      .select()
      .from(extratosImportados)
      .where(
        and(
          eq(extratosImportados.contaFinanceiraId, contaId),
          sql`exists (select 1 from jsonb_array_elements(${extratosImportados.transacoes}) t
               where t -> 'lancamentoIds' ?| ${sql`array[${sql.join(
                 [...ids].map((id) => sql`${id}`),
                 sql`, `,
               )}]::text[]`})`,
        ),
      );
    for (const x of extratos) {
      const reabertas: TransacaoGuardada[] = [];
      const transacoes = (x.transacoes as TransacaoGuardada[]).map((t) => {
        if (!t.lancamentoIds.some((id) => ids.has(id))) return t;
        const reaberta = { ...t, lancamentoIds: [], pendenciaId: randomUUID() };
        reabertas.push(reaberta);
        return reaberta;
      });
      await tx
        .update(extratosImportados)
        .set({ transacoes, status: 'importado' })
        .where(eq(extratosImportados.id, x.id));
      await tx
        .insert(conciliacaoPendencias)
        .values(reabertas.map((t) => novaPendencia(condominioId, x.id, t, agora)));
    }
  }
}
