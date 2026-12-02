/**
 * Regras de autenticação e conta (PRD §5.1, §13.1, §14.7): login com bloqueio por conta,
 * TOTP com anti-reuso, códigos de recuperação, `GET /me`, preferências e exportação LGPD.
 * Todas as funções recebem uma transação de plataforma (`comPlataforma`).
 */
import { and, asc, count, eq, isNull, sql } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { mascararCpf, type PapelCondominio } from '@kondify/shared';
import { PreferenciasNotificacao, type MeResposta } from '@kondify/shared/api';
import type { z } from 'zod';
import type { Config } from '../config.js';
import type { Usuario, UsuarioSessao } from '../contexto.js';
import { decifrar, hashEmail } from './cripto.js';
import { gravarPassoTotp, ultimoPassoTotp, type RegraFalhas } from './ratelimit.js';
import { temPapelDeGestao } from './sessao.js';
import {
  QTD_CODIGOS_RECUPERACAO,
  decifrarSegredoTotp,
  gerarCodigoRecuperacao,
  hashCodigoRecuperacao,
  verificarTotp,
} from './totp.js';
import { rotuloUnidade } from './unidades.js';
import { apagar } from '../http/banco.js';

const { usuarios, membros, condominios, unidades, blocos, codigosRecuperacao, prestadores } =
  schema;

const MIN = 60_000;

/** Login: 5 falhas em 15 min por conta, com bloqueio progressivo (15, 30, 60 min… até 24 h). */
export const LIMITE_LOGIN_CONTA: RegraFalhas = { max: 5, janelaMs: 15 * MIN, progressivo: true };

/** Recuperação de senha: link de uso único válido por 1 hora. */
export const VALIDADE_TOKEN_SENHA_MS = 60 * MIN;

/** A chave usa o HMAC do e-mail: vale igual para e-mail existente ou não (resposta neutra). */
export function chaveLoginConta(config: Config, email: string): string {
  return `falha:login-conta:${hashEmail(config, email)}`;
}

export async function buscarUsuarioPorEmail(tx: Transacao, email: string): Promise<Usuario | null> {
  const [u] = await tx
    .select()
    .from(usuarios)
    .where(
      and(
        sql`lower(${usuarios.email}) = ${email.trim().toLowerCase()}`,
        isNull(usuarios.anonimizadoEm),
      ),
    )
    .limit(1);
  return u ?? null;
}

/** Confere o TOTP e grava o passo (o mesmo código não vale duas vezes). */
export async function conferirCodigoTotp(
  tx: Transacao,
  config: Config,
  u: Pick<Usuario, 'id' | 'totpSegredoCifrado'>,
  codigo: string,
  agora: Date,
): Promise<boolean> {
  const segredo = decifrarSegredoTotp(config, u.id, u.totpSegredoCifrado);
  if (!segredo) return false;
  const ultimo = await ultimoPassoTotp(tx, u.id);
  const passo = verificarTotp(segredo, codigo, agora, ultimo);
  if (passo === null) return false;
  return gravarPassoTotp(tx, u.id, passo, agora);
}

/** Gasta um código de recuperação (condicional: dois pedidos juntos não usam o mesmo). */
export async function usarCodigoRecuperacao(
  tx: Transacao,
  config: Config,
  usuarioId: string,
  codigo: string,
  agora: Date,
): Promise<boolean> {
  const r = await tx
    .update(codigosRecuperacao)
    .set({ usadoEm: agora })
    .where(
      and(
        eq(codigosRecuperacao.usuarioId, usuarioId),
        eq(codigosRecuperacao.codigoHash, hashCodigoRecuperacao(config, codigo)),
        isNull(codigosRecuperacao.usadoEm),
      ),
    )
    .returning({ id: codigosRecuperacao.id });
  return r.length === 1;
}

/** Troca os códigos de recuperação por 10 novos (só o hash fica no banco). */
export async function gerarCodigosRecuperacao(
  tx: Transacao,
  config: Config,
  usuarioId: string,
  agora: Date,
): Promise<string[]> {
  const codigos = new Set<string>();
  while (codigos.size < QTD_CODIGOS_RECUPERACAO) codigos.add(gerarCodigoRecuperacao());
  await apagar(tx, codigosRecuperacao).where(eq(codigosRecuperacao.usuarioId, usuarioId));
  await tx.insert(codigosRecuperacao).values(
    [...codigos].map((c) => ({
      usuarioId,
      codigoHash: hashCodigoRecuperacao(config, c),
      criadoEm: agora,
    })),
  );
  return [...codigos];
}

export async function codigosRestantes(tx: Transacao, usuarioId: string): Promise<number> {
  const [r] = await tx
    .select({ n: count() })
    .from(codigosRecuperacao)
    .where(and(eq(codigosRecuperacao.usuarioId, usuarioId), isNull(codigosRecuperacao.usadoEm)));
  return Number(r?.n ?? 0);
}

/** 2FA obrigatório: superadmin ou papel de gestão em algum condomínio (PRD §3, D7). */
export async function doisFatoresObrigatorio(
  tx: Transacao,
  u: Pick<Usuario, 'id' | 'papelPlataforma'>,
): Promise<boolean> {
  return u.papelPlataforma === 'superadmin' || (await temPapelDeGestao(tx, u.id));
}

export function cpfMascarado(config: Config, u: Pick<Usuario, 'id' | 'cpfCifrado'>): string | null {
  if (!u.cpfCifrado) return null;
  const cpf = decifrar(config, u.cpfCifrado, `cpf:${u.id}`);
  return cpf ? mascararCpf(cpf) : '***.***.***-**';
}

export async function membrosDoUsuario(tx: Transacao, usuarioId: string) {
  const linhas = await tx
    .select({
      condominioId: membros.condominioId,
      condominioNome: condominios.nomeFantasia,
      papel: membros.papel,
      subtipo: membros.subtipo,
      unidadeId: membros.unidadeId,
      numero: unidades.numero,
      bloco: blocos.nome,
    })
    .from(membros)
    .innerJoin(condominios, eq(condominios.id, membros.condominioId))
    .leftJoin(unidades, eq(unidades.id, membros.unidadeId))
    .leftJoin(blocos, eq(blocos.id, unidades.blocoId))
    .where(and(eq(membros.usuarioId, usuarioId), eq(membros.ativo, true)))
    .orderBy(asc(condominios.nomeFantasia), asc(membros.papel));
  return linhas.map((l) => ({
    condominioId: l.condominioId,
    condominioNome: l.condominioNome,
    papel: l.papel as PapelCondominio,
    subtipo: (l.subtipo as 'proprietario' | 'inquilino' | null) ?? null,
    unidadeId: l.unidadeId,
    unidadeRotulo: l.numero ? rotuloUnidade(l.bloco, l.numero) : null,
  }));
}

export async function montarMe(
  tx: Transacao,
  config: Config,
  u: UsuarioSessao,
): Promise<z.input<typeof MeResposta>> {
  // Sessão parcial (falta o código do app): só o que leva à tela do código, nenhum dado pessoal (D61).
  if (u.totpAtivo && !u.sessaoDoisFatoresEm)
    return {
      id: u.id,
      nome: '',
      email: '',
      telefone: null,
      cpfMascarado: null,
      papelPlataforma: 'usuario',
      totpAtivo: true,
      sessaoVerificada: false,
      ehPrestador: false,
      membros: [],
    };
  const [p] = await tx
    .select({ id: prestadores.id })
    .from(prestadores)
    .where(eq(prestadores.usuarioId, u.id))
    .limit(1);
  return {
    id: u.id,
    nome: u.nome,
    email: u.email,
    telefone: u.telefone,
    cpfMascarado: cpfMascarado(config, u),
    papelPlataforma: u.papelPlataforma as 'usuario' | 'superadmin',
    totpAtivo: u.totpAtivo,
    sessaoVerificada: u.totpAtivo && !!u.sessaoDoisFatoresEm,
    ehPrestador: !!p,
    membros: await membrosDoUsuario(tx, u.id),
  };
}

export const PREFERENCIAS_PADRAO: z.output<typeof PreferenciasNotificacao> = {
  categorias: {},
  silencio: { inicio: '22:00', fim: '07:00' },
};

export function lerPreferencias(valor: unknown): z.output<typeof PreferenciasNotificacao> {
  const r = PreferenciasNotificacao.safeParse(valor);
  return r.success ? r.data : PREFERENCIAS_PADRAO;
}

/** Dados do usuário sem colunas de segredo (resposta, exportação). */
export function usuarioPublico(u: Usuario, config: Config) {
  return {
    id: u.id,
    nome: u.nome,
    email: u.email,
    telefone: u.telefone,
    cpfMascarado: cpfMascarado(config, u),
    papelPlataforma: u.papelPlataforma,
    totpAtivo: u.totpAtivo,
    termosAceitosEm: u.termosAceitosEm?.toISOString() ?? null,
    criadoEm: u.criadoEm.toISOString(),
  };
}
