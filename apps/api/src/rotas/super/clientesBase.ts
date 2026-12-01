/** Leitura dos clientes do /super com o resultado da regra única de acesso (A14). */
import { eq, or, sql, type SQL } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { diaEmSaoPaulo } from '@kondify/shared';
import { falha } from '../../http/erros.js';
import type { SaidaHandler } from '../../http/registrar.js';
import { acessoDe, lerTolerancia } from '../../servicos/plataforma.js';

const { condominios } = schema;
type Condominio = SaidaHandler<'superCondominio'>;

export const COLUNAS = {
  id: condominios.id,
  nomeFantasia: condominios.nomeFantasia,
  cnpj: condominios.cnpj,
  statusAssinatura: condominios.statusAssinatura,
  pilotoAte: condominios.pilotoAte,
  criadoEm: condominios.criadoEm,
  // Nomes explícitos: sem join, o Drizzle tira o prefixo da tabela dentro da subconsulta.
  unidades: sql<number>`(select count(*)::int from unidades u
    where u.condominio_id = condominios.id)`,
  membrosAtivos: sql<number>`(select count(distinct m.usuario_id)::int from membros m
    where m.condominio_id = condominios.id and m.ativo)`,
  acessoManual: condominios.acessoManual,
  acessoManualAte: condominios.acessoManualAte,
  proximoVencimento: sql<string | null>`(select a.proximo_vencimento::text from assinaturas_saas a
    where a.condominio_id = condominios.id)`,
};
const _selecionarClientes = (tx: Transacao) => tx.select(COLUNAS).from(condominios);
type LinhaCliente = Awaited<ReturnType<typeof _selecionarClientes>>[number];

export async function obterCondominio(tx: Transacao, id: string, agora: Date): Promise<Condominio> {
  const [c] = await tx.select(COLUNAS).from(condominios).where(eq(condominios.id, id));
  if (!c) throw falha('nao_encontrado');
  return resposta(c, agora, await lerTolerancia(tx, agora));
}

/** Resposta do cliente com o resultado da regra única de acesso. */
export function resposta(c: LinhaCliente, agora: Date, tolerancia: number): Condominio {
  const { proximoVencimento, ...resto } = c;
  const acesso = acessoDe(
    {
      status: c.statusAssinatura,
      pilotoAte: c.pilotoAte,
      proximoVencimento,
      acessoManual: c.acessoManual,
      acessoManualAte: c.acessoManualAte,
    },
    agora,
    tolerancia,
  );
  return {
    ...resto,
    statusAssinatura: c.statusAssinatura as Condominio['statusAssinatura'],
    acessoManual: c.acessoManual as Condominio['acessoManual'],
    escrita: acesso.escrita,
    motivoAcesso: acesso.motivo,
    criadoEm: c.criadoEm.toISOString(),
  };
}

/**
 * Filtros da lista de clientes (tela e CSV). `limitado` repete em SQL a regra `decidirAcesso`:
 * bloqueio manual, ou sem liberação vigente e com situação que limita ou prazo vencido.
 */
export function filtrosClientes(
  q: { busca?: string | undefined; status?: string | undefined; acesso?: string | undefined },
  agora: Date,
  tolerancia: number,
): (SQL | undefined)[] {
  const filtros: (SQL | undefined)[] = [];
  const texto = q.busca?.trim();
  if (texto) {
    const digitos = texto.replace(/\D/g, '');
    filtros.push(
      or(
        // Sem LIKE: % e _ digitados valem como texto.
        sql`position(lower(${texto}) in lower(${condominios.nomeFantasia})) > 0`,
        digitos.length === 14 ? eq(condominios.cnpj, digitos) : undefined,
      ),
    );
  }
  if (q.status) filtros.push(eq(condominios.statusAssinatura, q.status));
  const hoje = diaEmSaoPaulo(agora);
  const liberado = sql`coalesce(${condominios.acessoManual} = 'liberado' and (${condominios.acessoManualAte} is null or ${condominios.acessoManualAte} >= ${hoje}::date), false)`;
  if (q.acesso === 'liberado') filtros.push(liberado);
  if (q.acesso === 'bloqueado') filtros.push(eq(condominios.acessoManual, 'bloqueado'));
  if (q.acesso === 'limitado')
    filtros.push(sql`(${condominios.acessoManual} = 'bloqueado' or (not ${liberado} and (
      ${condominios.statusAssinatura} in ('inadimplente', 'suspensa', 'cancelada')
      or (case when ${condominios.statusAssinatura} = 'piloto' then ${condominios.pilotoAte}
          else (select a.proximo_vencimento from assinaturas_saas a where a.condominio_id = ${condominios.id}) end)
        < ${hoje}::date - ${tolerancia}::int)))`);
  return filtros;
}
