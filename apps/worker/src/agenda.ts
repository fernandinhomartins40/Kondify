/**
 * Agenda do worker (PRD §13.4), no fuso America/Sao_Paulo. Horários espaçados dos jobs do
 * Fuse Aprova na mesma VPS (backup dele às 03:30; o nosso às 04:15, plano §10.3).
 */
import type { BancoDados } from '@kondify/db';
import { FUSO } from '@kondify/shared';
import { consultarCobrancas, gerarCobrancas } from './bancosAgenda.js';
import { descreverErro, processarFila } from './fila.js';
import { avisarEmailsPendentes, criarHandlers, type Canais } from './canais.js';
import { verificarBackup } from './jobs/alertaBackup.js';
import { encerrarItensVencidos } from './jobs/assembleias.js';
import { apagarArquivosSoltos } from './jobs/arquivosSoltos.js';
import { executarBackup } from './jobs/backup.js';
import { aplicarRetencao, expirarTokens, limparPayloadsMortos } from './jobs/limpeza.js';
import { alertarManutencao } from './jobs/manutencao.js';
import { executarRegua } from './jobs/regua.js';
import type { Log } from './log.js';
import { alertasDeOperacao, avisosDoDia, sinalDeVida } from './plataforma.js';
import { atualizarAssinaturas } from './saas.js';

export { FUSO };

export interface Job {
  nome: NomeJob;
  cron: string;
  descricao: string;
  /** Nunca lança; `false` = falhou. */
  executar: () => Promise<boolean>;
}

export interface DepsJobs {
  db: BancoDados;
  log: Log;
  backupScript: string;
  backupDir?: string | undefined;
  /** ARQUIVOS_DIR (uploads). Sem ele, a limpeza dos arquivos soltos não roda. */
  arquivosDir?: string | undefined;
  canais: Canais;
  agora?: () => Date;
  continuar?: () => boolean;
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
  // Além da tabela do PRD §13.4 (D57): uploads que nenhum registro usa há mais de 24 h.
  'limpar-arquivos': {
    cron: '0 5 * * *',
    descricao: 'Apaga do disco e do banco os arquivos enviados e não usados há mais de 24 h.',
  },
  'assinaturas-saas': { cron: '0 * * * *', descricao: 'Faturas e status da assinatura (Asaas).' },
  // Além da tabela do PRD §13.4: alertas e prazo do dead-letter (A11).
  vigilancia: {
    cron: '30 * * * *',
    descricao:
      'Backup atrasado ou sem cifra, e-mails sem provedor, avisos da assinatura, alertas e prazo do dead-letter.',
  },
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
  const { db, log, canais } = deps;
  const agora = deps.agora ?? (() => new Date());
  const handlers = criarHandlers(db, canais);
  // Sem a configuração dos bancos, vale o mais restrito: o simulado fica desligado.
  const ambiente = canais.bancos?.ambiente ?? 'production';

  const executores: Record<NomeJob, () => Promise<boolean>> = {
    'processar-fila': async () => {
      await sinalDeVida(
        db,
        canais,
        agora(),
        process.env.APP_VERSION || process.env.DEPLOY_COMMIT || 'desenvolvimento',
      );
      await processarFila({ ...deps, handlers });
      return true;
    },
    'gerar-cobrancas': () => gerarCobrancas(db, log, agora(), ambiente),
    'consultar-cobrancas': () => consultarCobrancas(db, log, agora(), ambiente),
    'assinaturas-saas': () => atualizarAssinaturas(db, log, agora(), !!canais.asaas, canais.appUrl),
    'regua-cobranca': () => executarRegua(db, log, agora()),
    'alertas-manutencao': () => alertarManutencao(db, log, agora()),
    'encerrar-assembleias': () => encerrarItensVencidos(db, log, agora()),
    'expirar-tokens': async () => {
      log.info({ ...(await expirarTokens(db, agora())) }, 'expiração concluída');
      return true;
    },
    'limpar-arquivos': async () => {
      if (!deps.arquivosDir) {
        log.warn({}, 'ARQUIVOS_DIR ausente: arquivos soltos não foram apagados');
        return false;
      }
      log.info(
        { ...(await apagarArquivosSoltos(db, deps.arquivosDir, agora())) },
        'arquivos soltos apagados',
      );
      return true;
    },
    'retencao-lgpd': async () => {
      log.info({ ...(await aplicarRetencao(db, agora())) }, 'retenção concluída');
      return true;
    },
    vigilancia: async () => {
      await limparPayloadsMortos(db, agora());
      await avisarEmailsPendentes(db, canais, log);
      await avisosDoDia(db, canais.appUrl, agora());
      await alertasDeOperacao(db, canais.appUrl, agora());
      return verificarBackup(db, log, agora(), {
        backupDir: deps.backupDir,
        appUrl: canais.appUrl,
      });
    },
    backup: async () => (await executarBackup(deps.backupScript, log)).ok,
  };

  return (Object.keys(AGENDA) as NomeJob[]).map((nome) => ({
    nome,
    ...AGENDA[nome],
    executar: async () => {
      try {
        return await executores[nome]();
      } catch (e) {
        log.error({ job: nome, erro: descreverErro(e) }, 'job falhou');
        return false;
      }
    },
  }));
}

const horaSaoPaulo = new Intl.DateTimeFormat('en-GB', {
  timeZone: FUSO,
  hour: '2-digit',
  hourCycle: 'h23',
});

/**
 * Avisos do dia cujo horário já passou. Um deploy às 8h ou 9h perderia a ocorrência; rodar de
 * novo ao subir é seguro, porque cada aviso tem chave única.
 */
export function jobsDoDiaJaVencidos(agora: Date): NomeJob[] {
  const hora = Number(horaSaoPaulo.format(agora));
  return (
    [
      ['alertas-manutencao', 8],
      ['regua-cobranca', 9],
    ] as const
  )
    .filter(([, h]) => hora >= h)
    .map(([nome]) => nome);
}
