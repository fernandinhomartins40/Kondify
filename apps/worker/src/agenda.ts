/**
 * Agenda do worker (PRD §13.4), no fuso America/Sao_Paulo. Horários espaçados dos jobs do
 * Fuse Aprova na mesma VPS (backup dele às 03:30; o nosso às 04:15, plano §10.3).
 *
 * Onda 0: a agenda completa e o backup real; os demais jobs são implementados pela tarefa A11
 * (fila no Postgres com SKIP LOCKED, régua, notificações etc.) e por enquanto só registram
 * que ainda estão pendentes.
 */
import type { BancoDados } from '@kondify/db';
import { executarBackup } from './jobs/backup.js';
import type { Log } from './log.js';

export const FUSO = 'America/Sao_Paulo';

export interface Job {
  nome: string;
  cron: string;
  descricao: string;
  executar: () => Promise<void>;
}

export interface DepsJobs {
  db: BancoDados;
  log: Log;
  backupScript: string;
}

/** Expressões cron de cada job (minuto hora dia mês dia-da-semana). */
export const AGENDA = {
  'processar-fila': {
    cron: '*/5 * * * * *',
    descricao: 'Fila: registro de cobrança, webhooks, e-mails e notificações (a cada 5 s).',
  },
  'gerar-cobrancas': {
    cron: '0 6 * * *',
    descricao: 'Rascunho das cobranças dos condomínios no dia configurado.',
  },
  'consultar-cobrancas': {
    cron: '0 */2 * * *',
    descricao: 'Consulta cobranças registradas sem evento há mais de 2 h.',
  },
  'regua-cobranca': {
    cron: '0 9 * * *',
    descricao: 'Régua de cobrança (no máximo 1 mensagem por morador por dia).',
  },
  'alertas-manutencao': {
    cron: '0 8 * * *',
    descricao: 'Alertas 30/15/7 dias de manutenção e contratos.',
  },
  'encerrar-assembleias': {
    cron: '*/5 * * * *',
    descricao: 'Encerra itens de assembleia vencidos e apura.',
  },
  'expirar-tokens': { cron: '0 3 * * *', descricao: 'Expira convites, códigos e sessões.' },
  'assinaturas-saas': { cron: '0 * * * *', descricao: 'Faturas e status da assinatura (Asaas).' },
  backup: {
    cron: '15 4 * * *',
    descricao: 'pg_dump + arquivos, cifrado (age), 14 diários e 8 semanais.',
  },
  'retencao-lgpd': {
    cron: '0 4 * * 0',
    descricao:
      'Retenção: auditoria, eventos de webhook (180 dias) e registros de acesso (6 meses).',
  },
} as const;

export type NomeJob = keyof typeof AGENDA;

export function definirJobs(deps: DepsJobs): Job[] {
  const pendente = (nome: NomeJob) => async () => {
    deps.log.info({ job: nome }, 'job ainda não implementado (tarefa A11)');
  };
  return (Object.keys(AGENDA) as NomeJob[]).map((nome) => ({
    nome,
    ...AGENDA[nome],
    executar:
      nome === 'backup'
        ? async () => {
            await executarBackup(deps.backupScript, deps.log);
          }
        : pendente(nome),
  }));
}
