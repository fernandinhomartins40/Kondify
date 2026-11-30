/**
 * Boletos no banco (PRD §7.4, §8.4). Nada aqui usa a rede: bancos com API e CNAB viram jobs
 * persistentes, que o worker executa sem transação aberta. Só o `simulado` (local) registra na hora.
 *
 * Situação do boleto, pelas colunas da cobrança:
 * - sem `provedor` e sem nosso número: nenhum boleto;
 * - `provedor` sem nosso número: registro iniciado e ainda não confirmado. Pode haver um boleto no
 *   banco: só se registra de novo depois de consultar;
 * - `provedor` e nosso número: boleto ativo;
 * - `conexaoId` e nosso número sem `provedor`: boleto encerrado (cancelado ou rejeitado). O número
 *   continua guardado, para reconhecer um pagamento atrasado e nunca ser reutilizado;
 * - só nosso número: boleto emitido fora do Kondify (importado).
 *
 * Troca de boleto: cada boleto a cancelar tem uma marca em `eventos_bancarios` (`cancelar:…`) com
 * as cobranças `novas`. Enquanto ela não é processada (o banco confirmou), as novas não são
 * registradas: nunca há dois boletos pagáveis da mesma dívida.
 */
import { and, asc, eq, inArray, isNull, ne, notInArray, or, sql } from 'drizzle-orm';
import { ErroBancario, criarProvedorSimulado } from '@kondify/bancos';
import { schema, type Transacao } from '@kondify/db';
import { diaEmSaoPaulo } from '@kondify/shared';
import { falha } from './erros.js';

const { cobrancaItens, cobrancas, conexoesBancarias, eventosBancarios, jobs } = schema;

export type Ambiente = 'development' | 'production' | 'test';
export type Conexao = typeof conexoesBancarias.$inferSelect;
type Cobranca = typeof cobrancas.$inferSelect;

export const ehCnab = (provedor: string) => provedor === 'cnab240' || provedor === 'cnab400';

/** Descrição do item das cobranças importadas (a importação da A5 grava exatamente isto). */
const ITEM_IMPORTADO = 'Cobrança importada da administradora anterior';

const ABERTAS = ['emitida', 'registrada', 'vencida'];

/** "Seu número" no banco: derivado do id, é o mesmo em toda tentativa. */
export const seuNumeroDe = (cobrancaId: string) => cobrancaId.replace(/-/g, '').slice(-15);

/* ---------------------------------------------------------------------- fila */

export type TipoJobBanco =
  /** id da cobrança */
  | 'banco.registrar'
  | 'banco.cancelar'
  | 'banco.consultar'
  /** id do evento */
  | 'banco.evento'
  /** id da conexão */
  | 'banco.remessa'
  | 'banco.testar';

/**
 * Um job por (tipo, id), e só com o id. Pedir de novo reaproveita a linha já terminada; um job
 * pendente ou em execução nunca ganha um gêmeo, que poderia emitir um segundo boleto.
 */
export async function enfileirarBanco(
  tx: Transacao,
  condominioId: string,
  tipo: TipoJobBanco,
  ids: string[],
  agora: Date,
  intervaloMs = 0,
): Promise<void> {
  for (let i = 0; i < ids.length; i += 500) {
    await tx
      .insert(jobs)
      .values(
        ids.slice(i, i + 500).map((id, j) => ({
          tipo,
          condominioId,
          payload: { id },
          chaveUnica: `${tipo}:${id}`,
          executarEm: new Date(agora.getTime() + (i + j) * intervaloMs),
        })),
      )
      .onConflictDoUpdate({
        target: jobs.chaveUnica,
        set: {
          status: 'pendente',
          payload: sql`excluded.payload`,
          executarEm: sql`excluded.executar_em`,
          tentativas: 0,
          bloqueadoAte: null,
          ultimoErro: null,
          atualizadoEm: agora,
        },
        setWhere: inArray(jobs.status, ['concluido', 'morto']),
      });
  }
}

/* ------------------------------------------------------------------ registro */

/** Conexão das novas cobranças. O simulado nunca passa à frente de um banco real. */
export async function conexaoAtiva(tx: Transacao, condominioId: string) {
  const [c] = await tx
    .select({ id: conexoesBancarias.id, provedor: conexoesBancarias.provedor })
    .from(conexoesBancarias)
    .where(
      and(eq(conexoesBancarias.condominioId, condominioId), eq(conexoesBancarias.status, 'ativa')),
    )
    .orderBy(sql`${conexoesBancarias.provedor} = 'simulado'`, asc(conexoesBancarias.criadoEm))
    .limit(1);
  return c ?? null;
}

const AGUARDANDO_CANCELAMENTO =
  'Sem boleto por enquanto: aguardando o banco confirmar o cancelamento do boleto anterior.';

/** Pede o registro das cobranças emitidas. Nunca falha: o motivo fica em `erroRegistro`. */
export async function registrarNoBanco(
  tx: Transacao,
  lista: Cobranca[],
  conexao: { id: string | null; provedor: string } | null,
  agora: Date,
  ambiente: Ambiente,
): Promise<void> {
  if (!lista.length) return;
  const ids = lista.map((c) => c.id);
  const anotar = async (erroRegistro: string, alvos = ids) => {
    if (alvos.length)
      await tx.update(cobrancas).set({ erroRegistro }).where(inArray(cobrancas.id, alvos));
  };
  if (!conexao || (conexao.provedor !== 'simulado' && !conexao.id)) {
    await anotar('Sem boleto: o condomínio ainda não tem uma conexão bancária ativa.');
    return;
  }
  const presas = new Set(await bloqueadas(tx, ids));
  await anotar(AGUARDANDO_CANCELAMENTO, [...presas]);
  const livres = lista.filter((c) => !presas.has(c.id));
  if (!livres.length) return;
  const idsLivres = livres.map((c) => c.id);
  const { condominioId } = livres[0]!;

  if (ehCnab(conexao.provedor)) {
    await anotar('Sem boleto por enquanto: aguardando a próxima remessa CNAB.', idsLivres);
    await enfileirarBanco(tx, condominioId, 'banco.remessa', [conexao.id!], agora);
    return;
  }
  if (conexao.provedor !== 'simulado') {
    await anotar('Sem boleto por enquanto: aguardando o registro no banco.', idsLivres);
    await enfileirarBanco(tx, condominioId, 'banco.registrar', idsLivres, agora);
    return;
  }
  let banco;
  try {
    banco = criarProvedorSimulado({ nodeEnv: ambiente });
  } catch (e) {
    if (!(e instanceof ErroBancario)) throw e;
    await anotar(e.message, idsLivres);
    return;
  }
  for (const c of livres) {
    try {
      const r = await banco.registrarCobranca(
        { campos: {} },
        {
          id: c.id,
          seuNumero: seuNumeroDe(c.id),
          valorCentavos: c.valorCentavos,
          vencimento: c.vencimento,
          emissao: diaEmSaoPaulo(agora),
          pagador: { nome: 'Pagador simulado', documento: '' },
        },
      );
      await tx
        .update(cobrancas)
        .set({
          status: 'registrada',
          provedor: 'simulado',
          conexaoId: conexao.id,
          nossoNumero: r.nossoNumero,
          linhaDigitavel: r.linhaDigitavel ?? null,
          codigoBarras: r.codigoBarras ?? null,
          pixCopiaCola: r.pixCopiaECola ?? null,
          registradaEm: agora,
          erroRegistro: null,
        })
        .where(eq(cobrancas.id, c.id));
    } catch (e) {
      if (!(e instanceof ErroBancario)) throw e;
      await anotar(e.message, [c.id]);
    }
  }
}

/**
 * Emitidas sem boleto e ainda no prazo: as de antes da conexão e as que falharam. As importadas
 * só entram se alguém já pediu o boleto delas (têm `erroRegistro`), porque a administradora anterior
 * pode ter emitido um que não conhecemos.
 */
export function pendentesDeRegistro(
  tx: Transacao,
  condominioId: string,
  agora: Date,
): Promise<Cobranca[]> {
  return tx
    .select()
    .from(cobrancas)
    .where(
      and(
        eq(cobrancas.condominioId, condominioId),
        eq(cobrancas.status, 'emitida'),
        isNull(cobrancas.provedor),
        isNull(cobrancas.nossoNumero),
        sql`${cobrancas.vencimento} >= ${diaEmSaoPaulo(agora)}`,
        sql`(${cobrancas.erroRegistro} is not null or not exists (
          select 1 from ${cobrancaItens} i
           where i.cobranca_id = ${cobrancas.id} and i.descricao = ${ITEM_IMPORTADO}))`,
      ),
    )
    .orderBy(asc(cobrancas.vencimento), asc(cobrancas.id))
    .limit(1000)
    .for('update', { skipLocked: true });
}

export async function registrarPendentes(
  tx: Transacao,
  condominioId: string,
  agora: Date,
  ambiente: Ambiente,
): Promise<void> {
  const conexao = await conexaoAtiva(tx, condominioId);
  if (!conexao) return;
  const lista = await pendentesDeRegistro(tx, condominioId, agora);
  await registrarNoBanco(tx, lista, conexao, agora, ambiente);
}

/* -------------------------------------------------------------- cancelamento */

/**
 * Confere se a cobrança pode ser cancelada ou trocada sem deixar um boleto fora de controle. Quem
 * chama precisa usar `cancelarNoBanco` depois, na mesma transação.
 */
export function exigirBancoAlteravel(c: Cobranca, ambiente: Ambiente): void {
  if (!c.provedor) {
    // Com `conexaoId`, o boleto já foi encerrado no banco.
    if (!c.nossoNumero || c.conexaoId) return;
    throw falha(
      'conflito',
      'O boleto desta cobrança foi emitido fora do Kondify e pode continuar pagável. Receba por ele e registre a baixa manual.',
    );
  }
  if (c.provedor === 'simulado' && ambiente !== 'production') return;
  if (!c.nossoNumero)
    throw falha(
      'conflito',
      `O registro desta cobrança no banco (${c.provedor}) ainda não foi confirmado. Aguarde alguns minutos e, se continuar assim, confira no banco.`,
    );
  if (c.provedor === 'simulado' || !c.conexaoId)
    throw falha(
      'conflito',
      `Esta cobrança está registrada no banco (${c.provedor}), mas sem uma conexão para alterar o boleto.`,
    );
}

const cancelamentoPendente = () =>
  and(isNull(eventosBancarios.processadoEm), sql`${eventosBancarios.idEvento} like 'cancelar:%'`);
const novasDaMarca = sql`${eventosBancarios.payloadResumido} -> 'novas'`;

/** Cobranças que ainda esperam o cancelamento de um boleto anterior da mesma dívida. */
export async function bloqueadas(tx: Transacao, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const marcas = await tx
    .select({ novas: sql<string[]>`${novasDaMarca}` })
    .from(eventosBancarios)
    .where(cancelamentoPendente());
  const presas = new Set(marcas.flatMap((m) => m.novas));
  return ids.filter((id) => presas.has(id));
}

/**
 * Pede ao banco o cancelamento dos boletos das cobranças `antigas`. As `novas` só são registradas
 * depois que o banco confirmar todos. Chame ANTES de `registrarNoBanco(novas)`.
 */
export async function cancelarNoBanco(
  tx: Transacao,
  antigas: Cobranca[],
  novas: { id: string }[],
  agora: Date,
): Promise<void> {
  const acrescentar = sql`jsonb_set(${eventosBancarios.payloadResumido}, '{novas}',
    (${novasDaMarca}) || ${JSON.stringify(novas.map((c) => c.id))}::text::jsonb)`;
  // Uma antiga que nem chegou a ter boleto passa adiante a espera dela.
  if (novas.length)
    for (const c of antigas)
      await tx
        .update(eventosBancarios)
        .set({ payloadResumido: acrescentar })
        .where(
          and(
            eq(eventosBancarios.condominioId, c.condominioId),
            cancelamentoPendente(),
            sql`${novasDaMarca} @> ${JSON.stringify([c.id])}::text::jsonb`,
          ),
        );

  for (const c of antigas) {
    if (!c.provedor || c.provedor === 'simulado') continue;
    const [conexao] = await tx
      .select({ id: conexoesBancarias.id })
      .from(conexoesBancarias)
      .where(
        and(
          eq(conexoesBancarias.id, c.conexaoId!),
          eq(conexoesBancarias.provedor, c.provedor),
          ne(conexoesBancarias.status, 'desativada'),
        ),
      );
    if (!conexao)
      throw falha(
        'conflito',
        `A conexão com o banco (${c.provedor}) deste boleto foi desativada. Cancele o boleto no banco.`,
      );
    await tx
      .insert(eventosBancarios)
      .values({
        condominioId: c.condominioId,
        conexaoId: conexao.id,
        provedor: c.provedor,
        idEvento: `cancelar:${c.id}:${c.nossoNumero}`,
        payloadResumido: { tipo: 'cancelar', novas: novas.map((n) => n.id) },
        cobrancaId: c.id,
        criadoEm: agora,
      })
      .onConflictDoUpdate({
        target: [eventosBancarios.provedor, eventosBancarios.idEvento],
        set: { payloadResumido: acrescentar },
        setWhere: isNull(eventosBancarios.processadoEm),
      });
    await enfileirarBanco(
      tx,
      c.condominioId,
      ehCnab(c.provedor) ? 'banco.remessa' : 'banco.cancelar',
      [ehCnab(c.provedor) ? conexao.id : c.id],
      agora,
    );
  }
}

/** O banco confirmou que o boleto não pode mais ser pago: encerra e libera as cobranças novas. */
export async function encerrarBoleto(
  tx: Transacao,
  c: Cobranca,
  motivo: string,
  agora: Date,
  ambiente: Ambiente,
): Promise<void> {
  await tx
    .update(cobrancas)
    .set({
      provedor: null,
      linhaDigitavel: null,
      codigoBarras: null,
      pixCopiaCola: null,
      urlPdf: null,
      // Só interessa a quem ainda deve.
      erroRegistro: ABERTAS.includes(c.status) ? motivo : null,
      status: c.status === 'registrada' ? 'emitida' : c.status,
    })
    .where(eq(cobrancas.id, c.id));
  const marcas = await tx
    .update(eventosBancarios)
    .set({ processadoEm: agora })
    .where(and(eq(eventosBancarios.cobrancaId, c.id), cancelamentoPendente()))
    .returning({ novas: sql<string[]>`${novasDaMarca}` });
  const ids = [...new Set(marcas.flatMap((m) => m.novas))];
  if (!ids.length) return;
  const novas = await tx
    .select()
    .from(cobrancas)
    .where(
      and(
        inArray(cobrancas.id, ids),
        eq(cobrancas.status, 'emitida'),
        isNull(cobrancas.provedor),
        isNull(cobrancas.nossoNumero),
      ),
    );
  await registrarNoBanco(tx, novas, await conexaoAtiva(tx, c.condominioId), agora, ambiente);
}

/** A conexão ainda tem boleto que pode ser pago ou um cancelamento sem confirmação. */
export async function temBoletoAtivo(tx: Transacao, conexaoId: string): Promise<boolean> {
  const [c] = await tx
    .select({ id: cobrancas.id })
    .from(cobrancas)
    .where(
      and(
        eq(cobrancas.conexaoId, conexaoId),
        sql`${cobrancas.provedor} is not null`,
        or(notInArray(cobrancas.status, ['paga', 'paga_em_atraso']), isNull(cobrancas.nossoNumero)),
      ),
    )
    .limit(1);
  return !!c;
}
