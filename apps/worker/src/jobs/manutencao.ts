/**
 * Alertas de manutenção e contratos (PRD §10.7, §13.4), todo dia às 08:00, por e-mail para quem
 * opera o condomínio. Cada marco (30, 15, 7 dias) avisa uma vez por pessoa e vencimento; se o
 * worker ficar fora no dia exato, o aviso sai na execução seguinte.
 */
import { and, between, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { comCondominio, schema, type BancoDados } from '@kondify/db';
import {
  diaEmSaoPaulo,
  diasEntre,
  formatarDia,
  OPERACAO,
  somarDias,
  type Dia,
} from '@kondify/shared';
import type { Log } from '../log.js';
import { enfileirarNotificacoes } from '../notificacoes.js';
import { paraCadaCondominio } from './condominios.js';

const { contratos, itensManutencao, membros, usuarios } = schema;
const MARCOS = [30, 15, 7];

/** O menor marco que ainda alcança os dias restantes (29 dias → 30; 15 → 15; 3 → 7). */
export function marcoDoAlerta(restantes: number, extra = 0): number | null {
  const marcos = [...MARCOS, extra].filter((m) => m >= restantes && m > 0);
  return restantes >= 0 && marcos.length ? Math.min(...marcos) : null;
}

export async function alertarManutencao(db: BancoDados, log: Log, agora: Date): Promise<boolean> {
  const hoje = diaEmSaoPaulo(agora);
  return paraCadaCondominio(db, log, 'alertas-manutencao', async (condominioId) => {
    const dados = await comCondominio(db, { condominioId, usuarioId: null }, async (tx) => ({
      itens: await tx
        .select({
          id: itensManutencao.id,
          titulo: itensManutencao.titulo,
          vence: itensManutencao.proximoVencimento,
        })
        .from(itensManutencao)
        .where(
          and(
            eq(itensManutencao.condominioId, condominioId),
            eq(itensManutencao.ativo, true),
            between(itensManutencao.proximoVencimento, hoje, somarDias(hoje, MARCOS[0]!)),
          ),
        ),
      contratos: await tx
        .select({
          id: contratos.id,
          titulo: contratos.titulo,
          vence: contratos.fim,
          extra: contratos.alertaDiasAntes,
        })
        .from(contratos)
        .where(
          and(
            eq(contratos.condominioId, condominioId),
            eq(contratos.status, 'vigente'),
            gte(contratos.fim, hoje),
            sql`${contratos.fim} <= ${hoje}::date + greatest(${contratos.alertaDiasAntes}, 30)`,
          ),
        ),
      operadores: await tx
        .selectDistinct({ id: membros.usuarioId })
        .from(membros)
        .innerJoin(usuarios, eq(usuarios.id, membros.usuarioId))
        .where(
          and(
            eq(membros.condominioId, condominioId),
            eq(membros.ativo, true),
            inArray(membros.papel, [...OPERACAO]),
            isNull(usuarios.anonimizadoEm),
          ),
        ),
    }));

    const alertas: {
      chave: string;
      titulo: string;
      corpo: string;
      caminho: '/gestao/manutencao' | '/gestao/contratos';
    }[] = [];
    const acrescentar = (
      tipo: 'manutencao' | 'contrato',
      x: { id: string; titulo: string; vence: Dia },
      extra?: number,
    ) => {
      const restantes = diasEntre(hoje, x.vence);
      const marco = marcoDoAlerta(restantes, extra);
      if (marco === null) return;
      const quando = restantes === 0 ? 'hoje' : `em ${restantes} dia${restantes === 1 ? '' : 's'}`;
      alertas.push({
        chave: `${tipo}:${x.id}:${x.vence}:${marco}`,
        titulo: tipo === 'manutencao' ? 'Manutenção perto do vencimento' : 'Contrato perto do fim',
        corpo: `${x.titulo.slice(0, 500)}: vence ${quando} (${formatarDia(x.vence)}).`,
        caminho: tipo === 'manutencao' ? '/gestao/manutencao' : '/gestao/contratos',
      });
    };
    for (const i of dados.itens) acrescentar('manutencao', i);
    for (const { vence, extra, ...c } of dados.contratos)
      if (vence) acrescentar('contrato', { ...c, vence }, extra);

    await enfileirarNotificacoes(
      db,
      alertas.flatMap((a) =>
        dados.operadores.map(({ id }) => ({
          condominioId,
          chave: `${a.chave}:${id}`,
          notificacao: {
            usuarioId: id,
            categoria: 'manutencao' as const,
            titulo: a.titulo,
            corpo: a.corpo,
            canais: ['email' as const],
            caminho: a.caminho,
          },
        })),
      ),
      agora,
    );
  });
}
