/** Configuração da API, lida do ambiente (.env). Padrões seguros para dev/teste. */
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface Config {
  ambiente: 'development' | 'production' | 'test';
  host: string;
  porta: number;
  appUrl: string;
  /** HMAC que transforma o token da sessão no hash guardado no banco. */
  segredoSessao: string;
  /** AES-256-GCM (credenciais bancárias, TOTP, CPF): 32 bytes em hex. */
  chaveMestra: string;
  chaveMestraVersao: number;
  cookieSeguro: boolean;
  nivelLog: string;
  versao: string;
  arquivosDir: string;
  backupDir: string;
}

function numero(v: string | undefined, padrao: number): number {
  const n = Number(v);
  return v !== undefined && v !== '' && Number.isFinite(n) ? n : padrao;
}

export function lerConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const ambiente =
    env.NODE_ENV === 'production' ? 'production' : env.NODE_ENV === 'test' ? 'test' : 'development';
  const segredo = env.SESSION_SECRET ?? '';
  const chave = env.CHAVE_MESTRA ?? '';
  if (ambiente === 'production') {
    if (segredo.length < 32)
      throw new Error('SESSION_SECRET precisa ter pelo menos 32 caracteres em produção.');
    if (!/^[0-9a-f]{64}$/i.test(chave))
      throw new Error('CHAVE_MESTRA precisa ter 32 bytes em hex (64 caracteres) em produção.');
  }
  return {
    ambiente,
    host: env.HOST ?? '0.0.0.0',
    porta: numero(env.PORT, 3000),
    appUrl: (env.APP_URL ?? 'http://localhost:5173').replace(/\/+$/, ''),
    segredoSessao: segredo || 'segredo-de-desenvolvimento-nao-use-em-producao',
    // Chave fixa só fora de produção (dev/teste); produção recusa subir sem a real.
    chaveMestra: chave || '0'.repeat(64),
    chaveMestraVersao: numero(env.CHAVE_MESTRA_VERSAO, 1),
    cookieSeguro: !(env.COOKIE_SECURE === '0' || env.COOKIE_SECURE === 'false'),
    nivelLog: env.LOG_LEVEL ?? (ambiente === 'test' ? 'silent' : 'info'),
    versao: env.APP_VERSION || env.DEPLOY_COMMIT || 'desenvolvimento',
    arquivosDir: env.ARQUIVOS_DIR ?? join(tmpdir(), 'kondify-arquivos'),
    backupDir: env.BACKUP_DIR ?? join(tmpdir(), 'kondify-backups'),
  };
}

export function configTeste(sobrescrever: Partial<Config> = {}): Config {
  return { ...lerConfig({ NODE_ENV: 'test' }), ...sobrescrever };
}
