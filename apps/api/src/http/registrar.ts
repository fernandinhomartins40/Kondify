/**
 * Registra no Fastify TODAS as rotas do registro `ROTAS` (@kondify/shared/api), como no Fuse
 * Aprova. Para cada requisição, nesta ordem:
 *
 * 1. rate limit persistente declarado em `limite` (`por: 'ip' | 'usuario'` conta toda requisição;
 *    `por: 'conta'` só verifica o bloqueio por falhas, que o handler conta com `registrarFalha`);
 * 2. guarda declarada (`guardas.ts`);
 * 3. sem handler implementado: 501 em português (DEPOIS das guardas);
 * 4. validação Zod de params/query/corpo;
 * 5. handler: rotas `membro` rodam dentro de `comCondominio` (RLS do condomínio ativo), rotas
 *    `superadmin`/`prestador` dentro de `comPlataforma`; rotas públicas, de sessão, de login e
 *    webhooks recebem `ctx.plataforma(fn)` para abrir transações curtas (falhas de login precisam
 *    ser gravadas mesmo quando a resposta é um erro);
 * 6. validação da resposta (remove qualquer campo fora do contrato); `null` = 204,
 *    `'arquivo'` = X-Accel-Redirect, `'sse'` = o handler escreve no `reply`.
 */
import { createReadStream } from 'node:fs';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { comCondominio, comPlataforma, type Transacao } from '@kondify/db';
import {
  PREFIXO_API,
  type ROTAS,
  erroDeValidacao,
  listarRotas,
  type DefinicaoRota,
  type NomeRota,
} from '@kondify/shared/api';
import type { ArquivoParaEnviar, ContextoCondominio, Deps, UsuarioSessao } from '../contexto.js';
import { origemDe, type Origem } from '../servicos/auditoria.js';
import { caminhoAbsoluto, contentDisposition, tipoPorMime } from '../servicos/arquivos.js';
import {
  bloqueioAtivo,
  consumirLimite,
  registrarFalha,
  zerarFalhas,
} from '../servicos/ratelimit.js';
import { aplicarGuarda } from './guardas.js';
import { ErroHttp, erroHttpDoBanco, falha } from './erros.js';

type Def<N extends NomeRota> = (typeof ROTAS)[N];
type Saida<D, K extends string> = D extends { [P in K]: infer S }
  ? S extends z.ZodTypeAny
    ? z.output<S>
    : undefined
  : undefined;
type TipoGuarda<N extends NomeRota> = Def<N>['guarda']['tipo'];

export type SaidaHandler<N extends NomeRota> = Def<N>['resposta'] extends z.ZodTypeAny
  ? z.input<Def<N>['resposta']>
  : Def<N>['resposta'] extends 'arquivo'
    ? ArquivoParaEnviar
    : void;

type UsuarioDa<N extends NomeRota> =
  TipoGuarda<N> extends 'publica' | 'webhook' ? UsuarioSessao | null : UsuarioSessao;
type CondominioDa<N extends NomeRota> = TipoGuarda<N> extends 'membro' ? ContextoCondominio : null;
type TxDa<N extends NomeRota> = Def<N>['resposta'] extends 'sse'
  ? undefined
  : TipoGuarda<N> extends 'membro' | 'superadmin' | 'prestador'
    ? Transacao
    : undefined;

export interface Contexto<N extends NomeRota> {
  nome: N;
  req: FastifyRequest;
  reply: FastifyReply;
  deps: Deps;
  agora: Date;
  origem: Origem;
  usuario: UsuarioDa<N>;
  /** Condomínio ativo (X-Condominio validado) nas rotas `membro`. */
  condominio: CondominioDa<N>;
  /** Id do prestador nas rotas `prestador`. */
  prestadorId: TipoGuarda<N> extends 'prestador' ? string : null;
  /** Transação com RLS (membro) ou de plataforma (superadmin/prestador). */
  tx: TxDa<N>;
  params: Saida<Def<N>, 'params'>;
  query: Saida<Def<N>, 'query'>;
  corpo: Saida<Def<N>, 'corpo'>;
  /** Rotas `multipart`: o arquivo já lido (antes de abrir a transação), com o limite máximo. */
  arquivo: Def<N> extends { multipart: true } ? ArquivoRecebido : undefined;
  /**
   * Transação curta com o papel `kondify_plataforma`. Só nas rotas sem `ctx.tx` (no PGlite,
   * abrir outra transação dentro de uma aberta trava).
   */
  plataforma<T>(fn: (tx: Transacao) => Promise<T>): Promise<T>;
  /** Conta uma falha no limite `por: 'conta'` da rota (bloqueia ao atingir o máximo). */
  registrarFalha(): Promise<void>;
  /** Zera as falhas do limite `por: 'conta'` da rota (sucesso). */
  zerarFalhas(): Promise<void>;
}

export interface ArquivoRecebido {
  nomeDeclarado: string;
  conteudo: Buffer;
}

/**
 * Lê o único arquivo do multipart. O limite do plugin (LIMITE_MAXIMO_ARQUIVO) corta arquivos
 * maiores com 413; o limite por tipo é conferido pelo handler depois dos magic bytes.
 */
async function lerArquivo(req: FastifyRequest): Promise<ArquivoRecebido> {
  if (!req.isMultipart()) throw falha('validacao', 'Envie o arquivo como multipart/form-data.');
  const parte = await req.file();
  if (!parte) throw falha('validacao', 'Nenhum arquivo enviado.');
  const conteudo = await parte.toBuffer();
  return { nomeDeclarado: parte.filename ?? '', conteudo };
}

export type Handler<N extends NomeRota> = (ctx: Contexto<N>) => Promise<SaidaHandler<N>>;
export type Handlers = { [N in NomeRota]?: Handler<N> };

/** Resposta das rotas cujo módulo ainda não foi implementado (depois das guardas). */
export const CORPO_NAO_IMPLEMENTADO = {
  erro: 'Esta funcionalidade ainda não está disponível.',
  codigo: 'nao_implementado',
} as const;

function validar(schema: z.ZodTypeAny | undefined, valor: unknown): unknown {
  if (!schema) return undefined;
  const r = schema.safeParse(valor);
  if (!r.success) {
    const e = erroDeValidacao(r.error);
    throw falha('validacao', e.erro, e.campos);
  }
  return r.data;
}

function quem(def: DefinicaoRota, req: FastifyRequest): string {
  const l = def.limite!;
  if (l.por !== 'ip' && req.usuario) return `u:${req.usuario.id}`;
  return `ip:${req.ip}`;
}

const chaveLimite = (nome: NomeRota, def: DefinicaoRota, req: FastifyRequest) =>
  `rl:${def.limite!.balde ?? nome}:${quem(def, req)}`;
const chaveFalhas = (nome: NomeRota, def: DefinicaoRota, req: FastifyRequest) =>
  `falha:${def.limite!.balde ?? nome}:${quem(def, req)}`;

async function aplicarLimite(
  nome: NomeRota,
  def: DefinicaoRota,
  req: FastifyRequest,
  deps: Deps,
  agora: Date,
): Promise<void> {
  const l = def.limite;
  if (!l || !deps.rateLimit) return;
  if (l.por === 'conta') {
    const ate = await comPlataforma(deps.db, (tx) =>
      bloqueioAtivo(tx, chaveFalhas(nome, def, req), agora),
    );
    if (ate) throw falha('conta_bloqueada');
    return;
  }
  const r = await comPlataforma(deps.db, (tx) =>
    consumirLimite(tx, chaveLimite(nome, def, req), l.max, l.janelaMs, agora),
  );
  if (!r.permitido) throw falha('limite_requisicoes');
}

/** Entrega um arquivo: X-Accel-Redirect em produção; leitura direta em dev/teste (sem nginx). */
export function enviarArquivo(reply: FastifyReply, deps: Deps, arq: ArquivoParaEnviar) {
  const absoluto = caminhoAbsoluto(deps.config.arquivosDir, arq.caminho);
  const emLinha = tipoPorMime(arq.tipo)?.emLinha ?? false;
  reply
    .header('Content-Type', arq.tipo)
    .header('Content-Disposition', contentDisposition(arq.nome, emLinha))
    .header('Cache-Control', 'private, no-store')
    .header('X-Content-Type-Options', 'nosniff');
  if (deps.config.ambiente === 'production') {
    return reply.header('X-Accel-Redirect', `/arquivos-protegidos/${arq.caminho}`).send('');
  }
  return reply.send(createReadStream(absoluto));
}

export interface OpcoesRegistro {
  handlers: Handlers;
  /** Só estas rotas (o conector do super painel registra um subconjunto). Padrão: todas. */
  filtro?: (def: DefinicaoRota & { nome: NomeRota }) => boolean;
  /** Início do endereço; '' quando quem registra já tem prefixo. Padrão: PREFIXO_API. */
  prefixo?: string;
}

/** Registra todas as rotas de `ROTAS`. Devolve os nomes sem handler (respondem 501). */
export function registrarRotas(
  app: FastifyInstance,
  deps: Deps,
  opcoes: OpcoesRegistro,
): NomeRota[] {
  const pendentes: NomeRota[] = [];
  for (const def of listarRotas()) {
    if (opcoes.filtro && !opcoes.filtro(def)) continue;
    const nome = def.nome;
    const handler = opcoes.handlers[nome] as Handler<NomeRota> | undefined;
    if (!handler) pendentes.push(nome);
    app.route({
      method: def.metodo,
      url: (opcoes.prefixo ?? PREFIXO_API) + def.caminho,
      handler: async (req, reply) => {
        const agora = deps.relogio.agora();
        await aplicarLimite(nome, def, req, deps, agora);
        const g = await aplicarGuarda(def, req, deps, agora);
        if (!handler) return reply.status(501).send(CORPO_NAO_IMPLEMENTADO);

        const base = {
          nome,
          req,
          reply,
          deps,
          agora,
          origem: origemDe(req),
          usuario: g.usuario,
          condominio: g.condominio,
          prestadorId: g.prestadorId,
          tx: undefined as Transacao | undefined,
          params: validar(def.params, req.params),
          query: validar(def.query, req.query),
          corpo: def.multipart ? undefined : validar(def.corpo, req.body ?? {}),
          arquivo: def.multipart ? await lerArquivo(req) : undefined,
          plataforma: <T>(fn: (tx: Transacao) => Promise<T>) => comPlataforma(deps.db, fn),
          registrarFalha: async () => {
            const l = def.limite;
            if (!l || l.por !== 'conta' || !deps.rateLimit) return;
            await comPlataforma(deps.db, (tx) =>
              registrarFalha(
                tx,
                chaveFalhas(nome, def, req),
                { max: l.max, janelaMs: l.janelaMs },
                agora,
              ),
            );
          },
          zerarFalhas: async () => {
            const l = def.limite;
            if (!l || l.por !== 'conta' || !deps.rateLimit) return;
            await comPlataforma(deps.db, (tx) => zerarFalhas(tx, chaveFalhas(nome, def, req)));
          },
        };
        const executar = (tx?: Transacao) =>
          handler({ ...base, tx } as unknown as Contexto<NomeRota>);

        let resultado: unknown;
        try {
          if (def.resposta === 'sse') {
            resultado = await executar();
          } else if (def.guarda.tipo === 'membro') {
            const c = g.condominio!;
            resultado = await comCondominio(
              deps.db,
              { condominioId: c.id, usuarioId: g.usuario!.id },
              (tx) => executar(tx),
            );
          } else if (def.guarda.tipo === 'superadmin' || def.guarda.tipo === 'prestador') {
            resultado = await comPlataforma(deps.db, (tx) => executar(tx));
          } else {
            resultado = await executar();
          }
        } catch (e) {
          if (e instanceof ErroHttp) throw e;
          const conhecido = erroHttpDoBanco(e);
          if (conhecido) throw conhecido;
          throw e;
        }

        if (def.resposta === 'sse') return reply;
        if (def.resposta === null) return reply.status(204).send();
        if (def.resposta === 'arquivo')
          return enviarArquivo(reply, deps, resultado as ArquivoParaEnviar);
        const r = def.resposta.safeParse(resultado);
        if (!r.success) {
          req.log.error(
            { rota: nome, problemas: r.error.issues.slice(0, 5).map((i) => i.path.join('.')) },
            'resposta fora do contrato',
          );
          throw falha('interno');
        }
        return reply.send(r.data);
      },
    });
  }
  return pendentes;
}
