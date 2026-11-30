/**
 * @kondify/api: `criarApp(opcoes)` monta o Fastify com dependências injetáveis (banco,
 * config, e-mail, relógio), para produção, testes e E2E, como no Fuse Aprova.
 *
 * Todas as rotas vêm do registro `ROTAS` (@kondify/shared/api) e são registradas pelo
 * registrador (`http/registrar.ts`), que aplica guarda, rate limit persistente e validação de
 * entrada e de resposta. Rotas cujo módulo ainda não existe respondem 501 depois das guardas.
 */
import type { Socket } from 'node:net';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { sql } from 'drizzle-orm';
import { comPlataforma, type BancoDados } from '@kondify/db';
import {
  HEADER_CSRF,
  NOME_COOKIE_SESSAO,
  PREFIXO_API,
  VALOR_HEADER_CSRF,
  erroApi,
  instalarMensagensPtBr,
} from '@kondify/shared/api';
import { lerConfig, type Config } from './config.js';
import {
  relogioSistema,
  type Deps,
  type Mailer,
  type MensagemEmail,
  type Relogio,
  type UsuarioSessao,
  type VerificadorArquivo,
} from './contexto.js';
import { definirCookieSessao, limparCookieSessao } from './http/cookies.js';
import { ErroHttp, ehErroDeBanco } from './http/erros.js';
import { registrarRotas, type Handlers } from './http/registrar.js';
import { handlersArquivos } from './rotas/arquivos.js';
import { handlersAuth } from './rotas/auth.js';
import { handlersMe } from './rotas/me.js';
import { handlersPush } from './rotas/push.js';
import { handlersCondominio } from './rotas/condominio.js';
import { handlersFinanceiro, verificadorAnexoPublico } from './rotas/financeiro.js';
import { handlersBancos } from './rotas/bancos.js';
import { handlersAssembleias } from './rotas/assembleias.js';
import { handlersComunidade } from './rotas/comunidade.js';
import { handlersInicioMorador } from './rotas/morador.js';
import { handlersCotacoes } from './rotas/cotacoes.js';
import { handlersIa } from './rotas/ia.js';
import { handlersSaas } from './rotas/saas.js';
import { handlersSuper } from './rotas/super.js';
import { LIMITE_MAXIMO_ARQUIVO } from './servicos/arquivos.js';
import { centralDeEventos } from './servicos/assembleiasEventos.js';
import { criarMailerFila, criarMailerMemoria } from './servicos/authEmail.js';
import { criarVerificadorComunidade } from './servicos/comunidadeLeitura.js';
import { carregarSessao } from './servicos/sessao.js';
import { contarErro } from './servicos/super.js';

declare module 'fastify' {
  interface FastifyInstance {
    deps: Deps;
  }
  interface FastifyRequest {
    /** Usuário da sessão (cookie), carregado em todo request. Tem colunas de segredo: nunca devolva. */
    usuario: UsuarioSessao | null;
    /** Corpo bruto das rotas de webhook (validação de assinatura). */
    corpoBruto?: string;
    /**
     * Passo depois do commit, para o que não pode rodar com a transação da rota aberta (chamada
     * de rede ou papel da plataforma). O que ele devolve, já validado, é a resposta.
     */
    depoisDoCommit: (() => Promise<unknown>) | null;
  }
}

export interface OpcoesApp {
  db: BancoDados;
  config?: Config;
  mailer?: Mailer;
  relogio?: Relogio;
  /** Rate limit persistente (padrão: ligado). */
  rateLimit?: boolean;
  /** Handlers extras ou substitutos (módulos e testes). */
  handlers?: Handlers;
  verificadoresArquivo?: VerificadorArquivo[];
  logger?: FastifyServerOptions['logger'];
}

/** GET /api/saude (PRD §17): { ok, versao }, sem detalhes internos. */
const handlersSaude: Handlers = {
  async saude(ctx) {
    try {
      await ctx.deps.db.execute(sql`select 1`);
    } catch {
      throw new ErroHttp('banco_indisponivel');
    }
    return { ok: true as const, versao: ctx.deps.config.versao };
  },
};

/** Handlers implementados (cada módulo acrescenta o seu aqui). */
export const HANDLERS: Handlers = {
  ...handlersSaude,
  ...handlersAuth,
  ...handlersMe,
  ...handlersPush,
  ...handlersArquivos,
  ...handlersCondominio,
  ...handlersFinanceiro,
  ...handlersBancos,
  ...handlersAssembleias,
  ...handlersComunidade,
  ...handlersInicioMorador,
  ...handlersCotacoes,
  ...handlersIa,
  ...handlersSaas,
  ...handlersSuper,
};

export type { Deps } from './contexto.js';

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
  return {
    level: nivel,
    redact: { paths: CAMINHOS_REDACAO, censor: '[oculto]' },
    serializers: {
      // O modelo da rota, nunca a URL: ela tem token (convite, recuperação, webhook de banco).
      req: (req) => ({
        method: req.method,
        rota: req.routeOptions?.url ?? '[sem rota]',
        ip: req.ip,
      }),
    },
  };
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
  const tarefas = new Set<Promise<unknown>>();
  const deps: Deps = {
    db: opcoes.db,
    config,
    mailer:
      opcoes.mailer ??
      (config.ambiente === 'test' ? criarMailerMemoria() : criarMailerFila(opcoes.db)),
    relogio: opcoes.relogio ?? relogioSistema,
    log: app.log,
    rateLimit: opcoes.rateLimit ?? true,
    verificadoresArquivo: [
      verificadorAnexoPublico,
      criarVerificadorComunidade(() => deps.relogio.agora()),
      ...(opcoes.verificadoresArquivo ?? []),
    ],
    enviarEmail(m: MensagemEmail) {
      const p: Promise<void> = deps.mailer
        .enviar(m)
        .catch((e: Error) =>
          app.log.error({ assunto: m.assunto, erro: e.message }, 'falha ao enviar e-mail'),
        )
        // nosemgrep: kondify-rota-sem-guarda -- Set.delete, não é rota HTTP
        .finally(() => tarefas.delete(p));
      tarefas.add(p);
    },
    async aguardarTarefas() {
      while (tarefas.size) await Promise.all([...tarefas]);
    },
  };
  app.decorate('deps', deps);
  app.decorateRequest('usuario', null);
  app.decorateRequest('depoisDoCommit', null);

  await app.register(helmet, {
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    crossOriginResourcePolicy: { policy: 'same-origin' },
  });
  await app.register(cookie);
  await app.register(multipart, {
    limits: { fileSize: LIMITE_MAXIMO_ARQUIVO, files: 1, fields: 5, parts: 6, headerPairs: 50 },
  });

  // JSON: corpo vazio vale como "sem corpo"; webhooks guardam o corpo bruto (assinatura).
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, corpo, feito) => {
    const texto = String(corpo ?? '');
    if (req.url.startsWith(`${PREFIXO_API}/webhooks/`)) req.corpoBruto = texto;
    if (!texto.trim()) return feito(null, undefined);
    try {
      feito(null, JSON.parse(texto));
    } catch {
      feito(new ErroHttp('validacao', 'O corpo da requisição não é um JSON válido.'), undefined);
    }
  });
  // CapacitorHttp (Android) manda POST sem corpo como x-www-form-urlencoded: vazio = sem corpo.
  app.addContentTypeParser(
    'application/x-www-form-urlencoded',
    { parseAs: 'string' },
    (_req, corpo, feito) => {
      if (!String(corpo ?? '').trim()) return feito(null, undefined);
      const erro = new Error('Content-Type não suportado.') as Error & { statusCode: number };
      erro.statusCode = 415;
      feito(erro, undefined);
    },
  );

  // CSRF (plano §9.1.12): mutações exigem JSON e o cabeçalho X-Requested-With; webhooks isentos
  // (verificados por token/assinatura do provedor).
  app.addHook('onRequest', async (req) => {
    if (!METODOS_MUTACAO.has(req.method)) return;
    if (req.url.startsWith(`${PREFIXO_API}/webhooks/`)) return;
    if (req.headers[HEADER_CSRF] !== VALOR_HEADER_CSRF)
      throw new ErroHttp('proibido', 'Requisição recusada.');
  });

  // Sessão: carrega o usuário pelo cookie em toda requisição e renova o prazo com o uso.
  app.addHook('onRequest', async (req, reply) => {
    const token = req.cookies[NOME_COOKIE_SESSAO];
    if (!token) return;
    let s;
    try {
      s = await comPlataforma(deps.db, (tx) =>
        carregarSessao(tx, config, token, deps.relogio.agora()),
      );
    } catch (e) {
      if (ehErroDeBanco(e)) throw new ErroHttp('banco_indisponivel');
      throw e;
    }
    if (!s) {
      limparCookieSessao(reply, config);
      return;
    }
    req.usuario = s.usuario;
    if (s.renovada) definirCookieSessao(reply, config, token, s.expiraEm);
  });

  app.setErrorHandler((erro, req, reply) => {
    if (erro instanceof ErroHttp) return reply.status(erro.status).send(erro.corpo());
    const e = erro as { statusCode?: number; code?: string };
    if (e.code === 'FST_REQ_FILE_TOO_LARGE' || e.statusCode === 413)
      return reply.status(413).send(erroApi('arquivo_grande'));
    if (e.statusCode === 429) return reply.status(429).send(erroApi('limite_requisicoes'));
    if (e.statusCode === 415)
      return reply.status(415).send(erroApi('validacao', 'Tipo de conteúdo não suportado.'));
    if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) {
      return reply.status(e.statusCode).send(erroApi('validacao', 'Requisição inválida.'));
    }
    if (ehErroDeBanco(erro)) {
      req.log.error({ err: erro }, 'banco indisponível');
      return reply.status(503).send(erroApi('banco_indisponivel'));
    }
    req.log.error({ err: erro }, 'erro interno');
    return reply.status(500).send(erroApi('interno'));
  });
  // Roda depois do handler, com a transação já encerrada. Se ele (ou o commit) falhou, a resposta
  // é de erro e o passo é descartado.
  app.addHook('preSerialization', async (req, reply, corpo) => {
    const passo = req.depoisDoCommit;
    req.depoisDoCommit = null;
    return passo && reply.statusCode < 300 ? passo() : corpo;
  });
  app.addHook('onResponse', async (req, reply) =>
    contarErro(deps, req.routeOptions.url, reply.statusCode),
  );
  app.setNotFoundHandler((_req, reply) => reply.status(404).send(erroApi('nao_encontrado')));

  // SSE da assembleia: as conexões abertas segurariam o desligamento.
  app.addHook('preClose', () => centralDeEventos(deps).fechar());

  // O Node não fecha no desligamento a conexão que nunca mandou um pedido: ela o seguraria por
  // mais de 1 min. Pedidos em andamento continuam até o fim.
  const semPedido = new Set<Socket>();
  app.server.on('connection', (s: Socket) => {
    semPedido.add(s);
    s.once('close', () => semPedido.delete(s));
  });
  app.server.on('request', (req) => semPedido.delete(req.socket));
  app.addHook('preClose', async () => {
    for (const s of semPedido) s.destroy();
  });

  registrarRotas(app, deps, { handlers: { ...HANDLERS, ...opcoes.handlers } });

  return app;
}

export { lerConfig, configTeste, type Config } from './config.js';
export { criarRelogioTeste, type RelogioTeste } from './contexto.js';
export { criarMailerMemoria, type MailerMemoria } from './servicos/authEmail.js';
