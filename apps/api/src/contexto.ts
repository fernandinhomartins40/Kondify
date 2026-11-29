/**
 * Dependências injetáveis da API (banco, config, e-mail, relógio), para produção e testes,
 * e os tipos do contexto de cada requisição (usuário da sessão e condomínio ativo).
 */
import type { FastifyBaseLogger } from 'fastify';
import type { BancoDados, Transacao, schema } from '@kondify/db';
import type { PapelCondominio } from '@kondify/shared';
import type { Config } from './config.js';

export interface Relogio {
  agora(): Date;
}

export const relogioSistema: Relogio = { agora: () => new Date() };

export interface RelogioTeste extends Relogio {
  definir(d: Date | string): void;
  avancar(ms: number): void;
}

export function criarRelogioTeste(
  inicio: Date | string = '2026-11-20T12:00:00-03:00',
): RelogioTeste {
  let atual = new Date(inicio);
  return {
    agora: () => new Date(atual),
    definir: (d) => {
      atual = new Date(d);
    },
    avancar: (ms) => {
      atual = new Date(atual.getTime() + ms);
    },
  };
}

export interface MensagemEmail {
  para: string;
  assunto: string;
  html: string;
  texto: string;
}

/** Envio de e-mail (PRD §12). Em teste, `criarMailerMemoria`; em produção, enfileira para o worker. */
export interface Mailer {
  enviar(m: MensagemEmail): Promise<void>;
}

/** Arquivo a entregar numa rota `resposta: 'arquivo'` (X-Accel-Redirect). */
export interface ArquivoParaEnviar {
  /** Caminho relativo a ARQUIVOS_DIR (gravado pela API, nunca vindo do cliente). */
  caminho: string;
  nome: string;
  tipo: string;
}

/**
 * Regra extra de quem pode baixar um arquivo (D10). Os módulos registram verificadores para os
 * arquivos que referenciam (ex.: anexo de comunicado visível a moradores). Recebe a transação do
 * condomínio (RLS ativo).
 */
export type VerificadorArquivo = (
  tx: Transacao,
  arquivo: { id: string; enviadoPor: string | null },
  quem: { usuarioId: string; papeis: readonly PapelCondominio[] },
) => Promise<boolean>;

export interface Deps {
  db: BancoDados;
  config: Config;
  mailer: Mailer;
  relogio: Relogio;
  log: FastifyBaseLogger;
  /** Liga o rate limit persistente (padrão: ligado; só testes específicos desligam). */
  rateLimit: boolean;
  verificadoresArquivo: VerificadorArquivo[];
  /** Envia um e-mail sem bloquear a resposta (falhas vão para o log, sem o conteúdo). */
  enviarEmail(m: MensagemEmail): void;
  /** Espera as tarefas em segundo plano (e-mails). Útil em testes. */
  aguardarTarefas(): Promise<void>;
}

export type Usuario = typeof schema.usuarios.$inferSelect;

/** Usuário carregado da sessão. Tem colunas de segredo: NUNCA devolva este objeto numa resposta. */
export interface UsuarioSessao extends Usuario {
  sessaoId: string;
  /** TOTP confirmado nesta sessão (null = sessão parcial, se o 2FA estiver ativo). */
  sessaoDoisFatoresEm: Date | null;
  sessaoReautenticadoEm: Date | null;
}

/** Condomínio ativo (header X-Condominio validado contra `membros`). */
export interface ContextoCondominio {
  id: string;
  /** Papéis ativos do usuário neste condomínio. */
  papeis: PapelCondominio[];
  /** Unidades em que o usuário é morador neste condomínio. */
  unidadeIds: string[];
}
