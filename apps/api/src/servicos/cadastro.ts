/**
 * Cadastro de conta pelo site (PRD §4, jornada 1). A conta nasce sem senha, então ninguém entra
 * nela antes de abrir o link enviado ao e-mail: criar a senha pelo link confirma o endereço.
 */
import { and, eq, gte, isNotNull } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import type { CadastrarEntrada } from '@kondify/shared/api';
import { emailCadastro, emailCadastroExistente } from '@kondify/shared/emails';
import type { z } from 'zod';
import type { Config } from '../config.js';
import { auditar, type Origem } from './auditoria.js';
import { enfileirarEmail } from './authEmail.js';
import { gerarToken, hashEmail, hashToken } from './cripto.js';
import { consumirLimite } from './ratelimit.js';

const { tokensSenha, usuarios } = schema;

const HORA = 60 * 60_000;
export const VALIDADE_CADASTRO_MS = 24 * HORA;
const MAX_EMAILS_POR_HORA = 3;

/**
 * Marca antiga de e-mail confirmado (D45): o token usado fica com esta validade. A coluna
 * `usuarios.email_confirmado_em` (A14) é a fonte agora; a marca continua gravada e aceita só
 * durante a troca de versão, porque a versão anterior a lê. Remover depois do deploy da A14.
 */
export const EMAIL_CONFIRMADO_ATE = new Date('9999-12-31T00:00:00Z');

export async function emailConfirmado(tx: Transacao, usuarioId: string): Promise<boolean> {
  const [u] = await tx
    .select({ em: usuarios.emailConfirmadoEm, anonimizado: usuarios.anonimizadoEm })
    .from(usuarios)
    .where(eq(usuarios.id, usuarioId));
  // Conta excluída (anonimizada) nunca conta como confirmada.
  if (!u || u.anonimizado) return false;
  if (u.em) return true;
  const [t] = await tx
    .select({ id: tokensSenha.id })
    .from(tokensSenha)
    .where(
      and(
        eq(tokensSenha.usuarioId, usuarioId),
        isNotNull(tokensSenha.usadoEm),
        gte(tokensSenha.expiraEm, EMAIL_CONFIRMADO_ATE),
      ),
    )
    .limit(1);
  return !!t;
}

/** Os dois caminhos enviam um e-mail: só o dono dele descobre se a conta já existia. */
export async function cadastrar(
  tx: Transacao,
  config: Config,
  dados: z.output<typeof CadastrarEntrada>,
  origem: Origem,
  agora: Date,
): Promise<void> {
  const limite = `rl:cadastro-email:${hashEmail(config, dados.email)}`;
  if (!(await consumirLimite(tx, limite, MAX_EMAILS_POR_HORA, HORA, agora)).permitido) return;
  // O índice único do e-mail decide a corrida; a conta que já existe nunca é alterada.
  const [novo] = await tx
    .insert(usuarios)
    .values({ nome: dados.nome, email: dados.email, termosAceitosEm: agora, criadoEm: agora })
    .onConflictDoNothing()
    .returning({ id: usuarios.id });
  const appUrl = config.appUrl;
  if (!novo) {
    // Na mesma transação: não há e-mail sem a ação que o pediu.
    await enfileirarEmail(tx, dados.email, emailCadastroExistente({ appUrl }), agora);
    return;
  }
  const token = gerarToken(32);
  await tx.insert(tokensSenha).values({
    usuarioId: novo.id,
    tokenHash: hashToken(config, token),
    expiraEm: new Date(agora.getTime() + VALIDADE_CADASTRO_MS),
    criadoEm: agora,
  });
  await auditar(
    tx,
    {
      usuarioId: novo.id,
      acao: 'cadastro.termos_aceitos',
      entidade: 'usuario',
      entidadeId: novo.id,
      origem,
    },
    agora,
  );
  await enfileirarEmail(
    tx,
    dados.email,
    emailCadastro({ appUrl, link: `${appUrl}/cadastro/${token}` }),
    agora,
  );
}
