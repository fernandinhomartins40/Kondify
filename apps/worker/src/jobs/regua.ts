/**
 * Régua de cobrança (PRD §7.5), todo dia às 09:00: lembra quem recebe a cobrança da unidade nos
 * dias configurados. Só lê as cobranças. Como na API, o atraso conta do vencimento ORIGINAL (a
 * segunda via não reinicia a régua) e o valor é o devido de `valorDevido` (@kondify/financeiro).
 *
 * - Um aviso por pessoa por dia, somando unidades e condomínios: a chave é `regua:<pessoa>:<dia>`.
 *   Com dois condomínios no mesmo dia, vale o do atraso maior. O aviso sai pelos canais da régua.
 * - Push e WhatsApp levam só um texto neutro; os detalhes vão no e-mail da própria pessoa.
 * - Vale só no dia: fila parada não entrega lembrete velho.
 */
import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import { comCondominio, schema, type BancoDados } from '@kondify/db';
import {
  STATUS_ABERTOS,
  baseDaDivida,
  buscarCobrancas,
  valorDevido,
} from '@kondify/financeiro/financeiroCobrancas';
import {
  diaEmSaoPaulo,
  diasEntre,
  formatarDia,
  formatarReais,
  proximoDiaUtil,
  type Dia,
} from '@kondify/shared';
import { ConfiguracoesCondominio } from '@kondify/shared/api';
import type { Log } from '../log.js';
import { enfileirarNotificacoes, type Canal } from '../notificacoes.js';
import { paraCadaCondominio } from './condominios.js';

const { cobrancas, condominios, membros, unidades, usuarios } = schema;
const MAX_ITENS_EMAIL = 10;

type ConfigCobranca = ReturnType<typeof ConfiguracoesCondominio.parse>['cobranca'];

export interface ItemRegua {
  unidade: string;
  /** Vencimento original da dívida. */
  vencimento: Dia;
  /** Devido hoje, com encargos (ou desconto). */
  valorAtualizadoCentavos: number;
  /** Dias desde o vencimento original (negativo = ainda vai vencer). */
  passo: number;
}

function textoDoItem(i: ItemRegua, hoje: Dia, c: ConfigCobranca): string {
  const qual = `cobrança da unidade ${i.unidade} com vencimento em ${formatarDia(i.vencimento)}`;
  // Vencimento em dia não útil: até o próximo dia útil ainda não há atraso (PRD §7.3).
  if (diasEntre(proximoDiaUtil(i.vencimento), hoje) <= 0)
    return `Lembrete: a ${qual} está disponível no Kondify.`;
  if (i.passo < 30)
    return `Não identificamos o pagamento da ${qual}. Se você já pagou, desconsidere este aviso.`;
  // Com correção monetária, o índice é informado pelo síndico: o valor certo é o do Kondify.
  const valor = c.correcaoMonetaria
    ? 'O valor atualizado está no Kondify.'
    : `Valor atualizado até hoje: ${formatarReais(i.valorAtualizadoCentavos)}.`;
  const acordo =
    i.passo >= 60 ? ' Se preferir, fale com a administração sobre um acordo de parcelamento.' : '';
  return `Aviso formal: a ${qual} continua em aberto. ${valor}${acordo}`;
}

export function textoRegua(
  condominio: string,
  itens: ItemRegua[],
  hoje: Dia,
  c: ConfigCobranca,
): string {
  const ordenados = [...itens].sort((a, b) => b.passo - a.passo);
  return [
    `${condominio}:`,
    ...ordenados.slice(0, MAX_ITENS_EMAIL).map((i) => textoDoItem(i, hoje, c)),
    ...(itens.length > MAX_ITENS_EMAIL ? ['Veja as outras cobranças no Kondify.'] : []),
  ].join('\n');
}

interface Aviso {
  condominioId: string;
  condominio: string;
  canais: Canal[];
  config: ConfigCobranca;
  itens: ItemRegua[];
}

const maiorPasso = (a: Aviso) => Math.max(...a.itens.map((i) => i.passo));

/** Avisos do dia num condomínio, por pessoa. */
async function avisosDoCondominio(
  db: BancoDados,
  condominioId: string,
  hoje: Dia,
): Promise<Map<string, Aviso>> {
  return comCondominio(db, { condominioId, usuarioId: null }, async (tx) => {
    const avisos = new Map<string, Aviso>();
    const [cond] = await tx
      .select({ nome: condominios.nomeFantasia, configuracoes: condominios.configuracoes })
      .from(condominios)
      .where(eq(condominios.id, condominioId));
    if (!cond) return avisos;
    const { regua, cobranca: config } = ConfiguracoesCondominio.parse(cond.configuracoes);
    if (!regua.ativa || !regua.dias.length) return avisos;

    const doDia = (
      await buscarCobrancas(
        tx,
        and(
          eq(cobrancas.condominioId, condominioId),
          inArray(cobrancas.status, STATUS_ABERTOS),
          eq(cobrancas.cedida, false),
          isNull(cobrancas.acordoId),
        ),
      )
    ).filter((d) => regua.dias.includes(diasEntre(baseDaDivida(d).vencimento, hoje)));
    if (!doDia.length) return avisos;
    const dados = new Map(
      (
        await tx
          .select({
            id: unidades.id,
            numero: unidades.numero,
            responsavelId: unidades.responsavelFinanceiroId,
          })
          .from(unidades)
          .where(
            and(
              eq(unidades.condominioId, condominioId),
              inArray(unidades.id, [...new Set(doDia.map((d) => d.cobranca.unidadeId))]),
            ),
          )
      ).map((u) => [u.id, u]),
    );
    const abertas = doDia.flatMap((d) => {
      const u = dados.get(d.cobranca.unidadeId);
      if (!u) return [];
      const { vencimento } = baseDaDivida(d);
      return [
        {
          unidadeId: u.id,
          unidade: u.numero,
          responsavelId: u.responsavelId,
          vencimento,
          valorAtualizadoCentavos: valorDevido(d, hoje, config).totalCentavos,
        },
      ];
    });

    const responsaveis = abertas.flatMap((a) => a.responsavelId ?? []);
    const ativos = await tx
      .select({
        usuarioId: membros.usuarioId,
        unidadeId: membros.unidadeId,
        subtipo: membros.subtipo,
      })
      .from(membros)
      .innerJoin(usuarios, eq(usuarios.id, membros.usuarioId))
      .where(
        and(
          eq(membros.condominioId, condominioId),
          eq(membros.ativo, true),
          isNull(usuarios.anonimizadoEm),
          or(
            inArray(
              membros.unidadeId,
              abertas.map((a) => a.unidadeId),
            ),
            responsaveis.length ? inArray(membros.usuarioId, responsaveis) : undefined,
          ),
        ),
      );
    for (const a of abertas) {
      // Quem recebe a cobrança: o responsável financeiro ativo; sem ele, os proprietários.
      const destinatarios = ativos.some((m) => m.usuarioId === a.responsavelId)
        ? [a.responsavelId!]
        : ativos
            .filter((m) => m.unidadeId === a.unidadeId && m.subtipo === 'proprietario')
            .map((m) => m.usuarioId);
      const item = {
        unidade: a.unidade,
        vencimento: a.vencimento,
        valorAtualizadoCentavos: a.valorAtualizadoCentavos,
        passo: diasEntre(a.vencimento, hoje),
      };
      for (const usuarioId of new Set(destinatarios)) {
        const aviso = avisos.get(usuarioId);
        if (aviso) aviso.itens.push(item);
        else
          avisos.set(usuarioId, {
            condominioId,
            condominio: cond.nome,
            canais: regua.canais,
            config,
            itens: [item],
          });
      }
    }
    return avisos;
  });
}

export async function executarRegua(db: BancoDados, log: Log, agora: Date): Promise<boolean> {
  const hoje = diaEmSaoPaulo(agora);
  const porPessoa = new Map<string, Aviso>();
  const ok = await paraCadaCondominio(db, log, 'regua-cobranca', async (id) => {
    for (const [usuarioId, aviso] of await avisosDoCondominio(db, id, hoje)) {
      const outro = porPessoa.get(usuarioId);
      if (!outro || maiorPasso(aviso) > maiorPasso(outro)) porPessoa.set(usuarioId, aviso);
    }
  });
  const enfileiradas = await enfileirarNotificacoes(
    db,
    [...porPessoa].map(([usuarioId, a]) => ({
      condominioId: a.condominioId,
      chave: `regua:${usuarioId}:${hoje}`,
      notificacao: {
        usuarioId,
        categoria: 'cobranca' as const,
        titulo: 'Aviso do condomínio',
        corpo: 'Você tem um aviso do condomínio. Abra o Kondify para ver.',
        corpoEmail: textoRegua(a.condominio, a.itens, hoje, a.config),
        canais: a.canais,
        validoAteDia: hoje,
        caminho: '/m/cobrancas' as const,
      },
    })),
    agora,
  );
  log.info({ job: 'regua-cobranca', enfileiradas }, 'régua de cobrança');
  return ok;
}
