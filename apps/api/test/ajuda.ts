/**
 * Ambiente de teste da API: banco (PGlite, ou Postgres real com TESTE_DATABASE_URL) com seed,
 * app com relógio controlável, leitura dos e-mails da fila e atalhos para sessões, 2FA e chamadas tipadas por ROTAS.
 */
import { and, asc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { comPlataforma, schema } from '@kondify/db';
import { criarBancoTeste, type BancoTeste } from '@kondify/db/teste';
import { idFixo } from '@kondify/db/seed';
import { PREFIXO_API, ROTAS, montarCaminho, type NomeRota } from '@kondify/shared/api';
import { configTeste, criarApp, type OpcoesApp } from '../src/app.js';
import type { Config } from '../src/config.js';
import { criarRelogioTeste, type RelogioTeste } from '../src/contexto.js';
import { gerarHashSenha } from '../src/servicos/senhas.js';
import { abrirSessao, marcarReautenticado } from '../src/servicos/sessao.js';
import {
  cifrarSegredoTotp,
  gerarCodigoTotp,
  gerarSegredoTotp,
  PASSO_TOTP_S,
} from '../src/servicos/totp.js';

export const ID = {
  jardim: idFixo('condominio:jardim'),
  aurora: idFixo('condominio:aurora'),
  carlos: idFixo('usuario:carlos'),
  marta: idFixo('usuario:marta'),
  rafael: idFixo('usuario:rafael'),
  julia: idFixo('usuario:julia'),
  pedro: idFixo('usuario:pedro'),
  antonio: idFixo('usuario:antonio'),
  beatriz: idFixo('usuario:beatriz'),
  lucas: idFixo('usuario:lucas'),
  super: idFixo('usuario:super'),
};

export const SENHA = 'frase longa de teste 2026';
export const UUID_X = '3f0c7a8e-2b1d-4c5e-9f00-0123456789ab';

export interface Chamada {
  cookie?: string;
  condominio?: string;
  params?: Record<string, string>;
  query?: Record<string, string>;
  corpo?: unknown;
  ip?: string;
  headers?: Record<string, string>;
  /** Sem o cabeçalho CSRF (para testar a recusa). */
  semCsrf?: boolean;
}

export interface EmailNaFila {
  id: string;
  condominioId: string | null;
  para: string;
  assunto: string;
  html: string;
  texto: string;
}

export async function emailsNaFila(banco: BancoTeste, para?: string): Promise<EmailNaFila[]> {
  const { jobs } = schema;
  const linhas = await comPlataforma(banco.db, (tx) =>
    tx
      .select({ id: jobs.id, condominioId: jobs.condominioId, payload: jobs.payload })
      .from(jobs)
      .where(
        and(
          eq(jobs.tipo, 'email.enviar'),
          para ? sql`lower(${jobs.payload}->>'para') = ${para.toLowerCase()}` : undefined,
        ),
      )
      .orderBy(asc(jobs.criadoEm), asc(jobs.id)),
  );
  return linhas.map((l) => ({
    id: l.id,
    condominioId: l.condominioId,
    ...(l.payload as Omit<EmailNaFila, 'id' | 'condominioId'>),
  }));
}

/** Avisos (`notificacao.enviar`) cuja chave começa por `prefixo`: quem recebe e o texto. */
export async function avisosNaFila(
  banco: BancoTeste,
  prefixo: string,
): Promise<{ usuarioId: string; titulo: string; corpoEmail?: string; categoria: string }[]> {
  const { jobs } = schema;
  const linhas = await comPlataforma(banco.db, (tx) =>
    tx
      .select({ payload: jobs.payload })
      .from(jobs)
      .where(
        and(eq(jobs.tipo, 'notificacao.enviar'), sql`starts_with(${jobs.chaveUnica}, ${prefixo})`),
      )
      .orderBy(asc(jobs.id)),
  );
  return linhas.map((l) => l.payload as never);
}

/** O link do botão, conferido no HTML e no texto (os dois precisam ter o mesmo). */
export function linkDoEmail(e: EmailNaFila, caminho: RegExp): string {
  const noTexto = e.texto.match(new RegExp(String.raw`https?://\S*${caminho.source}\S*`))?.[0];
  const noHtml = e.html
    .match(new RegExp(`href="(https?://[^"]*${caminho.source}[^"]*)"`))?.[1]
    ?.replaceAll('&amp;', '&');
  if (!noTexto || noTexto !== noHtml)
    throw new Error(`link diferente no HTML e no texto: ${e.assunto}`);
  return noTexto;
}

export interface Ambiente {
  banco: BancoTeste;
  app: FastifyInstance;
  config: Config;
  relogio: RelogioTeste;
  /** E-mails gravados na fila (`email.enviar`), do mais antigo ao mais novo. */
  emails(para?: string): Promise<EmailNaFila[]>;
  /** Recria o app sobre o mesmo banco (simula reinício/deploy). */
  reiniciar(opcoes?: Partial<OpcoesApp>): Promise<void>;
  chamar(nome: NomeRota, c?: Chamada): Promise<LightMyRequestResponse>;
  fechar(): Promise<void>;
}

export async function criarAmbiente(opcoes: Partial<OpcoesApp> = {}): Promise<Ambiente> {
  const banco = await criarBancoTeste({ seed: true });
  const config = configTeste({ versao: 'teste', ...opcoes.config });
  const relogio = criarRelogioTeste('2026-11-20T12:00:00-03:00');
  const montar = (extra: Partial<OpcoesApp> = {}) =>
    criarApp({ db: banco.db, config, relogio, ...opcoes, ...extra });
  const amb: Ambiente = {
    banco,
    config,
    relogio,
    emails: (para) => emailsNaFila(banco, para),
    app: await montar(),
    async reiniciar(extra) {
      await amb.app.close();
      amb.app = await montar(extra);
    },
    chamar(nome, c = {}) {
      const def = ROTAS[nome];
      const headers: Record<string, string> = { ...c.headers };
      if (!c.semCsrf) headers['x-requested-with'] = 'kondify';
      if (c.cookie) headers.cookie = c.cookie;
      if (c.condominio) headers['x-condominio'] = c.condominio;
      if (c.ip) headers['x-forwarded-for'] = c.ip;
      const temCorpo = def.metodo !== 'GET' && c.corpo !== undefined;
      return amb.app.inject({
        method: def.metodo,
        url: PREFIXO_API + montarCaminho(def.caminho, c.params ?? {}),
        query: c.query,
        headers,
        ...(temCorpo ? { payload: c.corpo as object } : {}),
      });
    },
    async fechar() {
      await amb.app.close();
      await banco.fechar();
    },
  };
  return amb;
}

/** Valor do cookie de sessão de uma resposta (para as próximas chamadas). */
export function cookieDe(r: LightMyRequestResponse): string {
  const c = r.cookies.find((x) => x.name === 'kondify_sessao');
  if (!c) throw new Error(`sem cookie de sessão (status ${r.statusCode}: ${r.body})`);
  return `kondify_sessao=${c.value}`;
}

export async function definirSenha(amb: Ambiente, usuarioId: string, senha = SENHA) {
  const hash = await gerarHashSenha(senha);
  await comPlataforma(amb.banco.db, (tx) =>
    tx.update(schema.usuarios).set({ senhaHash: hash }).where(eq(schema.usuarios.id, usuarioId)),
  );
}

/** Ativa o TOTP do usuário e devolve o segredo. */
export async function ativarTotp(amb: Ambiente, usuarioId: string): Promise<string> {
  const segredo = gerarSegredoTotp();
  await comPlataforma(amb.banco.db, (tx) =>
    tx
      .update(schema.usuarios)
      .set({
        totpAtivo: true,
        totpAtivadoEm: amb.relogio.agora(),
        totpSegredoCifrado: cifrarSegredoTotp(amb.config, usuarioId, segredo),
      })
      .where(eq(schema.usuarios.id, usuarioId)),
  );
  return segredo;
}

/** Código TOTP do instante atual do relógio de teste; avança um passo para não repetir. */
export function codigoAtual(amb: Ambiente, segredo: string): string {
  amb.relogio.avancar(PASSO_TOTP_S * 1000);
  return gerarCodigoTotp(segredo, amb.relogio.agora());
}

/** Abre uma sessão direto no banco (sem passar pelo login). */
export async function sessaoDe(
  amb: Ambiente,
  usuarioId: string,
  opcoes: { doisFatores?: boolean; reautenticado?: boolean } = {},
): Promise<string> {
  const agora = amb.relogio.agora();
  const s = await comPlataforma(amb.banco.db, async (tx) => {
    const s = await abrirSessao(tx, amb.config, usuarioId, { ip: '127.0.0.1' }, agora, {
      doisFatores: opcoes.doisFatores,
    });
    if (opcoes.reautenticado) await marcarReautenticado(tx, s.sessaoId, agora);
    return s;
  });
  return `kondify_sessao=${s.token}`;
}

let ipSeq = 0;
/** IP único por teste (o rate limit por IP é persistente e o banco é compartilhado no arquivo). */
export function ipNovo(): string {
  ipSeq += 1;
  return `10.20.${Math.floor(ipSeq / 250)}.${(ipSeq % 250) + 1}`;
}
