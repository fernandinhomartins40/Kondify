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
  /** Chave anterior (rotação, SEGURANCA.md §5): só decifra; tudo novo usa a atual. */
  chaveMestraAnterior: { chave: string; versao: number } | null;
  cookieSeguro: boolean;
  nivelLog: string;
  versao: string;
  arquivosDir: string;
  backupDir: string;
  /** Chave pública VAPID do Web Push (PRD §12). */
  vapidPublica: string;
  /** Token do webhook do Asaas (cabeçalho asaas-access-token). */
  asaasWebhookToken: string;
  /** Há chave e o endereço é oficial. A chave fica só no worker, que faz as chamadas. */
  asaasConfigurado: boolean;
  /** Preço do SaaS (PRD §15); null = não configurado, e nunca vale zero. */
  precoBaseCentavos: number | null;
  precoPorUnidadeCentavos: number | null;
  /** IA opcional (PRD §11); null = sem chave ou fora do endereço do Fusai. */
  fusai: {
    apiKey: string;
    baseUrl: string;
    modelo: string;
    /** Só nos testes. */
    fetch?: typeof fetch;
  } | null;
  /** Assinatura do super painel (D64); vazia = conector desligado. */
  fuseAdminKey: string;
}

const BASE_FUSAI = 'https://api.fusai.com.br/v1';

function lerFusai(env: NodeJS.ProcessEnv): Config['fusai'] {
  const apiKey = env.FUSAI_API_KEY ?? '';
  const baseUrl = (env.FUSAI_BASE_URL || BASE_FUSAI).replace(/\/+$/, '');
  if (!apiKey || baseUrl !== BASE_FUSAI) return null;
  return { apiKey, baseUrl, modelo: env.FUSAI_MODELO || 'fuse/deepseek-chat' };
}

const BASES_ASAAS = ['https://api.asaas.com/v3', 'https://api-sandbox.asaas.com/v3'];

/** Centavos inteiros; vazio ou inválido = não configurado. */
function preco(v: string | undefined): number | null {
  return v && /^\d{1,9}$/.test(v) ? Number(v) : null;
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
  const anterior = env.CHAVE_MESTRA_ANTERIOR ?? '';
  if (anterior && !/^[0-9a-f]{64}$/i.test(anterior))
    throw new Error('CHAVE_MESTRA_ANTERIOR precisa ter 32 bytes em hex (64 caracteres).');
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
    chaveMestraAnterior: anterior
      ? { chave: anterior, versao: numero(env.CHAVE_MESTRA_ANTERIOR_VERSAO, 0) }
      : null,
    cookieSeguro: !(env.COOKIE_SECURE === '0' || env.COOKIE_SECURE === 'false'),
    nivelLog: env.LOG_LEVEL ?? (ambiente === 'test' ? 'silent' : 'info'),
    versao: env.APP_VERSION || env.DEPLOY_COMMIT || 'desenvolvimento',
    arquivosDir: env.ARQUIVOS_DIR ?? join(tmpdir(), 'kondify-arquivos'),
    backupDir: env.BACKUP_DIR ?? join(tmpdir(), 'kondify-backups'),
    vapidPublica: env.VAPID_PUBLIC_KEY ?? '',
    asaasWebhookToken: env.ASAAS_WEBHOOK_TOKEN ?? '',
    asaasConfigurado:
      !!env.ASAAS_API_KEY && BASES_ASAAS.includes((env.ASAAS_BASE_URL ?? '').replace(/\/+$/, '')),
    precoBaseCentavos: preco(env.PRECO_BASE_CENTAVOS),
    precoPorUnidadeCentavos: preco(env.PRECO_POR_UNIDADE_CENTAVOS),
    fusai: lerFusai(env),
    fuseAdminKey: (env.FUSE_ADMIN_KEY ?? '').length >= 32 ? env.FUSE_ADMIN_KEY! : '',
  };
}

export function configTeste(sobrescrever: Partial<Config> = {}): Config {
  return { ...lerConfig({ NODE_ENV: 'test' }), ...sobrescrever };
}
