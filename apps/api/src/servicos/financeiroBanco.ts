/**
 * Ponte com o conector bancário enquanto a A7 não existe. Só o `simulado` (sem rede nem
 * credencial) funciona, e só quando o condomínio tem uma conexão ativa com ele. Nos outros casos a
 * cobrança é emitida sem boleto, com o motivo visível em `erroRegistro` (PRD §7.4).
 *
 * A A7 troca `registrarNoBanco` pela fila e `exigirBancoAlteravel` pelas chamadas ao banco.
 */
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { ErroBancario, criarProvedorSimulado } from '@kondify/bancos';
import { schema, type Transacao } from '@kondify/db';
import { diaEmSaoPaulo } from '@kondify/shared';
import type { Config } from '../config.js';
import { falha } from '../http/erros.js';

const { cobrancas, conexoesBancarias } = schema;

export type Ambiente = Config['ambiente'];
type Cobranca = typeof cobrancas.$inferSelect;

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

/** Registra cobranças emitidas. Nunca falha: o motivo fica em `erroRegistro`. */
export async function registrarNoBanco(
  tx: Transacao,
  lista: Cobranca[],
  conexao: { id: string | null; provedor: string } | null,
  agora: Date,
  ambiente: Ambiente,
): Promise<void> {
  if (!lista.length) return;
  const recusar = (erroRegistro: string) =>
    tx
      .update(cobrancas)
      .set({ erroRegistro })
      .where(
        inArray(
          cobrancas.id,
          lista.map((c) => c.id),
        ),
      );
  if (!conexao) {
    await recusar('Sem boleto: o condomínio ainda não tem uma conexão bancária ativa.');
    return;
  }
  if (conexao.provedor !== 'simulado') {
    await recusar(`Sem boleto: o registro no banco (${conexao.provedor}) ainda não está pronto.`);
    return;
  }
  let banco;
  try {
    banco = criarProvedorSimulado({ nodeEnv: ambiente });
  } catch (e) {
    if (!(e instanceof ErroBancario)) throw e;
    await recusar(e.message);
    return;
  }
  for (const c of lista) {
    try {
      const r = await banco.registrarCobranca(
        { campos: {} },
        {
          id: c.id,
          seuNumero: c.id.replace(/-/g, '').slice(-15),
          valorCentavos: c.valorCentavos,
          vencimento: c.vencimento,
          emissao: diaEmSaoPaulo(agora),
          // O simulado não usa o pagador; a A7 monta os dados reais.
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
      await tx.update(cobrancas).set({ erroRegistro: e.message }).where(eq(cobrancas.id, c.id));
    }
  }
}

/**
 * Cancelar ou trocar uma cobrança registrada num banco real sem avisar o banco deixaria dois
 * boletos pagáveis. Até a A7, só o simulado (fora de produção) permite.
 */
export function exigirBancoAlteravel(c: Cobranca, ambiente: Ambiente): void {
  if (!c.nossoNumero || (c.provedor === 'simulado' && ambiente !== 'production')) return;
  throw falha(
    'conflito',
    `Esta cobrança está registrada no banco (${c.provedor}) e a alteração no banco ainda não está disponível.`,
  );
}
