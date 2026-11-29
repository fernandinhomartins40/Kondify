/**
 * @kondify/api: `criarApp(opcoes)` monta o Fastify com dependências injetáveis (banco,
 * config), para produção, testes e E2E, como no Fuse Aprova.
 *
 * Onda 0: só a base (helmet, cookies, logs com redação, erros padronizados, CSRF e
 * GET /api/saude). As guardas, o contexto multi-inquilino e as rotas do registro `ROTAS`
 * entram nas tarefas A2 (acesso) e A5–A12 (módulos).
 */
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { sql } from 'drizzle-orm';
import type { BancoDados } from '@kondify/db';
import {
  HEADER_CSRF,
  PREFIXO_API,
  ROTAS,
  VALOR_HEADER_CSRF,
  erroApi,
  instalarMensagensPtBr,
} from '@kondify/shared/api';
import { lerConfig, type Config } from './config.js';
import { ErroHttp } from './http/erros.js';

declare module 'fastify' {
  interface FastifyInstance {
    deps: Deps;
  }
}

export interface Deps {
  db: BancoDados;
  config: Config;
}

export interface OpcoesApp {
  db: BancoDados;
  config?: Config;
  logger?: FastifyServerOptions['logger'];
}

/**
 * Logs sem senha, token, cookie, credencial, CPF, payload Pix ou corpo de webhook
 * (PRD §14.10, plano §9.1.10).
 */
export const CAMINHOS_REDACAO = [
  'req.headers.cookie',
  'req.headers.authorization',
  'req.headers["asaas-access-token"]',
  'req.headers["x-signature"]',
  'res.headers["set-cookie"]',
  '*.senha',
  '*.novaSenha',
  '*.senhaAtual',
  '*.token',
  '*.codigo',
  '*.codigoRecuperacao',
  '*.cpf',
  '*.credenciais',
  '*.segredo',
  '*.pixCopiaECola',
  '*.payload',
  '*.corpo',
];

export function opcoesLogger(nivel: string): FastifyServerOptions['logger'] {
  return { level: nivel, redact: { paths: CAMINHOS_REDACAO, censor: '[oculto]' } };
}

const METODOS_MUTACAO = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export async function criarApp(opcoes: OpcoesApp): Promise<FastifyInstance> {
  const config = opcoes.config ?? lerConfig();
  instalarMensagensPtBr();
  const app = Fastify({
    // Só o nginx do container fala com a API; ele sobrescreve X-Forwarded-For com o IP real.
    trustProxy: true,
    bodyLimit: 1024 * 1024,
    logger: opcoes.logger ?? opcoesLogger(config.nivelLog),
    disableRequestLogging: config.ambiente === 'test',
  });
  const deps: Deps = { db: opcoes.db, config };
  app.decorate('deps', deps);

  await app.register(helmet, {
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    crossOriginResourcePolicy: { policy: 'same-origin' },
  });
  await app.register(cookie);

  // CSRF (plano §9.1.12): mutações exigem JSON e o cabeçalho X-Requested-With; webhooks isentos
  // (verificados por token/assinatura do provedor).
  app.addHook('onRequest', async (req) => {
    if (!METODOS_MUTACAO.has(req.method)) return;
    if (req.url.startsWith(`${PREFIXO_API}/webhooks/`)) return;
    if (req.headers[HEADER_CSRF] !== VALOR_HEADER_CSRF)
      throw new ErroHttp('proibido', 'Requisição recusada.');
  });

  app.setErrorHandler((erro, req, reply) => {
    if (erro instanceof ErroHttp) return reply.status(erro.status).send(erro.corpo());
    const e = erro as { statusCode?: number };
    if (e.statusCode === 429) return reply.status(429).send(erroApi('limite_requisicoes'));
    if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) {
      return reply.status(e.statusCode).send(erroApi('validacao', 'Requisição inválida.'));
    }
    req.log.error({ err: erro }, 'erro interno');
    return reply.status(500).send(erroApi('interno'));
  });
  app.setNotFoundHandler((_req, reply) => reply.status(404).send(erroApi('nao_encontrado')));

  // GET /api/saude (PRD §17): { ok, versao }, sem detalhes internos.
  const saude = ROTAS.saude;
  // nosemgrep: kondify-rota-sem-guarda -- ROTAS.saude (guarda pública); o registrador chega na tarefa A2
  app.get(PREFIXO_API + saude.caminho, async (_req, reply) => {
    try {
      await deps.db.execute(sql`select 1`);
    } catch {
      return reply.status(503).send(erroApi('banco_indisponivel'));
    }
    return saude.resposta.parse({ ok: true, versao: config.versao });
  });

  return app;
}

export { lerConfig, configTeste, type Config } from './config.js';
