/**
 * O que o banco informa sobre um boleto (webhook, consulta ou retorno CNAB), num caminho só. Toda
 * baixa passa por `baixarCobranca()`; o que não puder ser baixado com certeza vira pendência.
 * Toda função roda numa transação de `comCondominio`.
 */
import { createHash } from 'node:crypto';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { EventoBancario, ReferenciaCobranca, SituacaoBancaria } from '@kondify/bancos';
import { schema, type Transacao } from '@kondify/db';
import { diaEmSaoPaulo, ehDiaValido, formatarDia, formatarReais } from '@kondify/shared';
import { encerrarBoleto, seuNumeroDe, type Ambiente, type Conexao } from './financeiroBanco.js';
import {
  baixarCobranca,
  estaAberta,
  travarCobranca,
  type Cobranca,
} from './financeiroCobrancas.js';

const { cobrancas, conciliacaoPendencias, eventosBancarios, lancamentos } = schema;

export type EventoGuardado = typeof eventosBancarios.$inferSelect;

/** O que fica guardado de um evento: só o necessário, sem dados do pagador nem Pix (PRD §14.10). */
export interface EventoResumido {
  tipo: EventoBancario['tipo'];
  ref: Partial<ReferenciaCobranca>;
  valorPagoCentavos?: number;
  data?: string;
  codigo?: string;
  exigeConfirmacao: boolean;
}

/** Texto vindo do banco: só ASCII visível e curto (o Postgres recusa o caractere nulo). */
const texto = (v: string | undefined) =>
  v === undefined ? undefined : v.replace(/[^\x20-\x7e]/g, '').slice(0, 100);

function resumir(e: EventoBancario): EventoResumido {
  const ref = {
    nossoNumero: texto(e.ref.nossoNumero),
    idExterno: texto(e.ref.idExterno),
    seuNumero: texto(e.ref.seuNumero),
  };
  return JSON.parse(
    JSON.stringify({
      tipo: e.tipo,
      ref,
      valorPagoCentavos: e.valorPagoCentavos,
      data: texto(e.dataOcorrencia),
      codigo: texto(e.codigo),
      exigeConfirmacao: e.exigeConfirmacao,
    }),
  ) as EventoResumido;
}

/**
 * Guarda cada evento uma única vez e devolve só os novos. A conexão faz parte da chave: um
 * condomínio não consegue ocupar o id de um evento de outro.
 */
export async function gravarEventos(
  tx: Transacao,
  conexao: Conexao,
  eventos: EventoBancario[],
  agora: Date,
): Promise<EventoGuardado[]> {
  const novos: EventoGuardado[] = [];
  for (let i = 0; i < eventos.length; i += 500)
    novos.push(
      ...(await tx
        .insert(eventosBancarios)
        .values(
          eventos.slice(i, i + 500).map((e) => ({
            condominioId: conexao.condominioId,
            conexaoId: conexao.id,
            provedor: conexao.provedor,
            idEvento: `${conexao.id}:${createHash('sha256').update(e.idEvento).digest('hex')}`,
            payloadResumido: resumir(e),
            criadoEm: agora,
          })),
        )
        .onConflictDoNothing()
        .returning()),
    );
  return novos;
}

/** Id do título no banco, quando ele é diferente do nosso número (ex.: a fatura da Cora). */
export async function guardarIdExterno(
  tx: Transacao,
  conexao: Pick<Conexao, 'id' | 'provedor'>,
  c: Pick<Cobranca, 'id' | 'condominioId'>,
  idExterno: string,
  agora: Date,
): Promise<void> {
  // Fica sem `processadoEm`: a retenção de 180 dias não pode apagar o vínculo.
  await tx
    .insert(eventosBancarios)
    .values({
      condominioId: c.condominioId,
      conexaoId: conexao.id,
      provedor: conexao.provedor,
      idEvento: `registro:${c.id}`,
      payloadResumido: { tipo: 'registro', idExterno },
      cobrancaId: c.id,
      criadoEm: agora,
    })
    .onConflictDoNothing();
}

const ehRegistro = sql`${eventosBancarios.idEvento} like 'registro:%'`;

/** Referência para falar com o banco sobre uma cobrança já registrada. */
export async function referenciaDe(tx: Transacao, c: Cobranca): Promise<ReferenciaCobranca> {
  const [r] = await tx
    .select({ idExterno: sql<string>`${eventosBancarios.payloadResumido} ->> 'idExterno'` })
    .from(eventosBancarios)
    .where(and(eq(eventosBancarios.cobrancaId, c.id), ehRegistro));
  return {
    nossoNumero: c.nossoNumero!,
    seuNumero: seuNumeroDe(c.id),
    ...(r ? { idExterno: r.idExterno } : {}),
  };
}

/**
 * Cobrança a que a referência pertence. `certa` só quando o boleto é desta conexão: o número de um
 * boleto importado pode coincidir com o de outra conta, então ele serve apenas de pista.
 */
export async function localizar(
  tx: Transacao,
  conexao: Conexao,
  ref: Partial<ReferenciaCobranca>,
): Promise<{ id: string; certa: boolean } | null> {
  if (ref.nossoNumero) {
    const achadas = await tx
      .select({ id: cobrancas.id, conexaoId: cobrancas.conexaoId })
      .from(cobrancas)
      .where(
        and(
          eq(cobrancas.condominioId, conexao.condominioId),
          eq(cobrancas.nossoNumero, ref.nossoNumero),
        ),
      )
      .orderBy(sql`${cobrancas.provedor} is null`, cobrancas.id);
    const certa = achadas.find((c) => c.conexaoId === conexao.id);
    if (certa) return { id: certa.id, certa: true };
    const importadas = achadas.filter((c) => c.conexaoId === null);
    if (importadas.length === 1) return { id: importadas[0]!.id, certa: false };
  }
  if (ref.idExterno) {
    const [r] = await tx
      .select({ id: eventosBancarios.cobrancaId })
      .from(eventosBancarios)
      .where(
        and(
          eq(eventosBancarios.conexaoId, conexao.id),
          ehRegistro,
          sql`${eventosBancarios.payloadResumido} ->> 'idExterno' = ${ref.idExterno}`,
        ),
      );
    if (r?.id) return { id: r.id, certa: true };
  }
  return null;
}

export interface Informe {
  situacao: SituacaoBancaria;
  valorPagoCentavos?: number | undefined;
  data?: string | undefined;
}

export type ResultadoInforme = 'baixada' | 'ja_baixada' | 'pendencia' | 'sem_efeito';

/** Uma pendência aberta ou já tratada com o mesmo texto não é criada de novo. */
export async function criarPendencia(
  tx: Transacao,
  p: {
    condominioId: string;
    cobrancaId: string | null;
    eventoId: string | null;
    descricao: string;
    valorCentavos?: number | undefined;
    criticidade?: 'media' | 'critica';
  },
  agora: Date,
): Promise<void> {
  const descricao = p.descricao.slice(0, 500);
  const igual = p.cobrancaId
    ? and(
        eq(conciliacaoPendencias.cobrancaId, p.cobrancaId),
        eq(conciliacaoPendencias.descricao, descricao),
      )
    : p.eventoId
      ? eq(conciliacaoPendencias.eventoBancarioId, p.eventoId)
      : undefined;
  if (igual) {
    const [ja] = await tx
      .select({ id: conciliacaoPendencias.id })
      .from(conciliacaoPendencias)
      .where(igual)
      .limit(1);
    if (ja) return;
  }
  await tx.insert(conciliacaoPendencias).values({
    condominioId: p.condominioId,
    tipo: 'evento_sem_cobranca',
    criticidade: p.criticidade ?? 'critica',
    descricao,
    valorCentavos: p.valorCentavos ?? null,
    cobrancaId: p.cobrancaId,
    eventoBancarioId: p.eventoId,
    criadoEm: agora,
  });
}

/** Uma baixa deste dia já foi desfeita por alguém: o banco repetir o aviso não pode refazê-la. */
async function baixaEstornada(tx: Transacao, cobrancaId: string, data: string): Promise<boolean> {
  const [l] = await tx
    .select({ id: lancamentos.id })
    .from(lancamentos)
    .where(
      and(
        eq(lancamentos.cobrancaId, cobrancaId),
        eq(lancamentos.data, data),
        isNull(lancamentos.estornoDe),
        sql`exists (select 1 from lancamentos e where e.estorno_de = ${lancamentos.id})`,
      ),
    )
    .limit(1);
  return !!l;
}

/** Aplica o que o banco informou. Só chame com informação confiável (D24). */
export async function aplicarInforme(
  tx: Transacao,
  conexao: Conexao,
  alvo: { cobranca: { id: string; certa: boolean } | null; numero?: string | undefined },
  informe: Informe,
  eventoId: string | null,
  agora: Date,
  ambiente: Ambiente,
): Promise<ResultadoInforme> {
  const { cobranca } = alvo;
  const { situacao, valorPagoCentavos: valor, data } = informe;
  const pendencia = async (descricao: string, criticidade: 'media' | 'critica' = 'critica') => {
    await criarPendencia(
      tx,
      {
        condominioId: conexao.condominioId,
        cobrancaId: cobranca?.id ?? null,
        eventoId,
        descricao,
        valorCentavos: valor,
        criticidade,
      },
      agora,
    );
    return 'pendencia' as const;
  };
  const boleto = `boleto ${alvo.numero || 'sem número'}`;

  if (situacao === 'paga') {
    const valido =
      valor !== undefined &&
      Number.isSafeInteger(valor) &&
      valor > 0 &&
      data !== undefined &&
      ehDiaValido(data) &&
      data <= diaEmSaoPaulo(agora);
    if (!valido)
      return pendencia(
        `O banco informou o pagamento do ${boleto} sem um valor e uma data válidos. Confira no banco.`,
      );
    const pago = `pagamento de ${formatarReais(valor)} em ${formatarDia(data)}`;
    if (!cobranca)
      return pendencia(`O banco informou ${pago} do ${boleto}, que não é de nenhuma cobrança.`);
    if (!cobranca.certa)
      return pendencia(
        `O banco informou ${pago} do ${boleto}. O número é igual ao desta cobrança importada: confira e registre a baixa manual.`,
      );
    // Trava antes de olhar os lançamentos, como a baixa faz.
    const c = await travarCobranca(tx, cobranca.id);
    if (estaAberta(c) && (await baixaEstornada(tx, c.id, data)))
      return pendencia(
        `O banco continua informando ${pago}, mas essa baixa foi estornada. Confira e, se for o caso, registre a baixa manual.`,
      );
    return baixarCobranca(
      tx,
      conexao.condominioId,
      {
        cobrancaId: c.id,
        pagoEm: data,
        valorPagoCentavos: valor,
        contaFinanceiraId: conexao.contaFinanceiraId,
        origem: 'banco',
        eventoBancarioId: eventoId,
        usuarioId: null,
      },
      agora,
    );
  }

  if (!cobranca?.certa) return 'sem_efeito';
  const c = await travarCobranca(tx, cobranca.id);
  // Boleto já encerrado, ou de outra tentativa.
  if (!c.provedor || !c.nossoNumero || c.status.startsWith('paga')) return 'sem_efeito';
  if (situacao === 'cancelada')
    await encerrarBoleto(
      tx,
      c,
      'Boleto cancelado no banco. Emita a segunda via para gerar outro.',
      agora,
      ambiente,
    );
  if (situacao === 'rejeitada') {
    if (c.registradaEm)
      return pendencia(`O banco recusou uma instrução do ${boleto}. Confira no banco.`, 'media');
    await encerrarBoleto(
      tx,
      c,
      'O banco rejeitou este boleto. Corrija os dados e altere o vencimento para gerar outro.',
      agora,
      ambiente,
    );
  }
  if (situacao === 'registrada' && !c.registradaEm)
    await tx
      .update(cobrancas)
      .set({
        registradaEm: agora,
        erroRegistro: null,
        status: c.status === 'emitida' ? 'registrada' : c.status,
      })
      .where(eq(cobrancas.id, c.id));
  return 'sem_efeito';
}

const SITUACAO_DO_EVENTO: Partial<Record<EventoBancario['tipo'], SituacaoBancaria>> = {
  paga: 'paga',
  cancelada: 'cancelada',
  rejeitada: 'rejeitada',
  registrada: 'registrada',
};

/** Trava o evento e devolve o conteúdo, ou null se ele já foi processado. */
export async function travarEvento(
  tx: Transacao,
  id: string,
): Promise<{ evento: EventoGuardado; resumo: EventoResumido } | null> {
  const [evento] = await tx
    .select()
    .from(eventosBancarios)
    .where(and(eq(eventosBancarios.id, id), isNull(eventosBancarios.processadoEm)))
    .for('update');
  return evento ? { evento, resumo: evento.payloadResumido as EventoResumido } : null;
}

/** Aplica um evento guardado, uma única vez. `confirmado` é a resposta da consulta (D24). */
export async function processarEvento(
  tx: Transacao,
  conexao: Conexao,
  eventoId: string,
  agora: Date,
  ambiente: Ambiente,
  confirmado?: { cobrancaId: string; informe: Informe },
): Promise<ResultadoInforme> {
  const e = await travarEvento(tx, eventoId);
  if (!e) return 'sem_efeito';
  const { resumo } = e;
  const numero = resumo.ref.nossoNumero ?? resumo.ref.idExterno;
  const cobranca = await localizar(tx, conexao, resumo.ref);
  let resultado: ResultadoInforme = 'sem_efeito';
  if (!resumo.exigeConfirmacao) {
    const situacao = SITUACAO_DO_EVENTO[resumo.tipo];
    if (situacao)
      resultado = await aplicarInforme(
        tx,
        conexao,
        { cobranca, numero },
        { situacao, valorPagoCentavos: resumo.valorPagoCentavos, data: resumo.data },
        e.evento.id,
        agora,
        ambiente,
      );
  } else if (confirmado && cobranca?.certa && cobranca.id === confirmado.cobrancaId) {
    resultado = await aplicarInforme(
      tx,
      conexao,
      { cobranca, numero },
      confirmado.informe,
      e.evento.id,
      agora,
      ambiente,
    );
  } else if (resumo.tipo === 'paga') {
    await criarPendencia(
      tx,
      {
        condominioId: conexao.condominioId,
        cobrancaId: cobranca?.id ?? null,
        eventoId: e.evento.id,
        descricao: `Aviso de pagamento do boleto ${numero || 'sem número'}, que não é de nenhuma cobrança desta conexão. O banco não confirmou: confira o extrato.`,
      },
      agora,
    );
    resultado = 'pendencia';
  }
  await tx
    .update(eventosBancarios)
    .set({ processadoEm: agora, cobrancaId: cobranca?.certa ? cobranca.id : null })
    .where(eq(eventosBancarios.id, e.evento.id));
  return resultado;
}

/** Trava em ordem de id as cobranças de um lote de eventos, para dois lotes não travarem entre si. */
export async function travarDoLote(
  tx: Transacao,
  conexao: Conexao,
  eventos: EventoBancario[],
): Promise<void> {
  const numeros = [...new Set(eventos.flatMap((e) => e.ref.nossoNumero ?? []))];
  for (let i = 0; i < numeros.length; i += 1000)
    await tx
      .select({ id: cobrancas.id })
      .from(cobrancas)
      .where(
        and(
          eq(cobrancas.conexaoId, conexao.id),
          inArray(cobrancas.nossoNumero, numeros.slice(i, i + 1000)),
        ),
      )
      .orderBy(cobrancas.id)
      .for('update');
}
