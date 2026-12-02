/**
 * Rotas de autenticação (PRD §5.1, §13.1): entrar, 2FA, sair, recuperar/redefinir senha,
 * convites e reautenticação. Mensagens neutras: nada revela se um e-mail existe (R1-08).
 */
import { and, eq, gt, isNull } from 'drizzle-orm';
import { schema, uuidv7, type Transacao } from '@kondify/db';
import type { Usuario } from '../contexto.js';
import { definirCookieSessao, limparCookieSessao } from '../http/cookies.js';
import { falha } from '../http/erros.js';
import type { Contexto, Handlers } from '../http/registrar.js';
import { auditar, type Origem } from '../servicos/auditoria.js';
import {
  LIMITE_LOGIN_CONTA,
  VALIDADE_TOKEN_SENHA_MS,
  buscarUsuarioPorEmail,
  chaveLoginConta,
  conferirCodigoTotp,
  usarCodigoRecuperacao,
} from '../servicos/auth.js';
import { emailCadastro, emailRecuperacao, emailSenhaAlterada } from '@kondify/shared/emails';
import { enfileirarEmail } from '../servicos/authEmail.js';
import { EMAIL_CONFIRMADO_ATE, VALIDADE_CADASTRO_MS, cadastrar } from '../servicos/cadastro.js';
import { cifrar, gerarToken, hashCpf, hashToken } from '../servicos/cripto.js';
import { bloqueioAtivo, minutosAte, registrarFalha, zerarFalhas } from '../servicos/ratelimit.js';
import { conferirSenha, gerarHashSenha, problemaNaSenha } from '../servicos/senhas.js';
import {
  VALIDADE_REAUTENTICACAO_MS,
  abrirSessao,
  marcarDoisFatores,
  marcarReautenticado,
  revogarSessao,
  revogarSessoesDoUsuario,
} from '../servicos/sessao.js';

const { usuarios, tokensSenha, convites, condominios, membros, registrosAcesso } = schema;

type CtxSessao = Contexto<'authEntrar'> | Contexto<'authConviteAceitar'> | Contexto<'pCadastro'>;

/** Abre a sessão, grava o registro de acesso (Marco Civil) e envia o cookie. */
export async function iniciarSessao(
  ctx: CtxSessao,
  tx: Transacao,
  u: Pick<Usuario, 'id'>,
  origem: Origem,
): Promise<void> {
  const s = await abrirSessao(
    tx,
    ctx.deps.config,
    u.id,
    { ip: origem.ip, userAgent: ctx.req.headers['user-agent'] ?? null },
    ctx.agora,
  );
  await tx.insert(registrosAcesso).values({
    usuarioId: u.id,
    ip: origem.ip ?? 'desconhecido',
    porta: origem.porta,
    userAgent: ctx.req.headers['user-agent']?.slice(0, 300) ?? null,
    em: ctx.agora,
  });
  definirCookieSessao(ctx.reply, ctx.deps.config, s.token, s.expiraEm);
}

export function resumoUsuario(u: Usuario) {
  return { id: u.id, nome: u.nome, papelPlataforma: u.papelPlataforma as 'usuario' | 'superadmin' };
}

export const handlersAuth: Handlers = {
  async authEntrar(ctx) {
    const { config } = ctx.deps;
    const { email, senha } = ctx.corpo;
    const chave = chaveLoginConta(config, email);
    if (ctx.deps.rateLimit) {
      const ate = await ctx.plataforma((tx) => bloqueioAtivo(tx, chave, ctx.agora));
      if (ate)
        throw falha(
          'conta_bloqueada',
          `Muitas tentativas. Por segurança, o acesso ficou bloqueado. Tente de novo ${minutosAte(ate, ctx.agora)}.`,
        );
    }
    const u = await ctx.plataforma((tx) => buscarUsuarioPorEmail(tx, email));
    // conferirSenha gasta o mesmo tempo quando o usuário não existe ou não tem senha.
    const ok = await conferirSenha(u?.senhaHash, senha);
    if (!u || !ok) {
      if (ctx.deps.rateLimit)
        await ctx.plataforma((tx) => registrarFalha(tx, chave, LIMITE_LOGIN_CONTA, ctx.agora));
      if (u) {
        await ctx.plataforma((tx) =>
          auditar(
            tx,
            {
              usuarioId: u.id,
              acao: 'auth.falha',
              entidade: 'usuario',
              entidadeId: u.id,
              origem: ctx.origem,
            },
            ctx.agora,
          ),
        );
      }
      throw falha('credenciais_invalidas');
    }
    if (u.bloqueadoAte && u.bloqueadoAte > ctx.agora) throw falha('conta_bloqueada');
    // Sessão anterior deste navegador (se houver) é encerrada: o login sempre gera um token novo.
    const anterior = ctx.req.usuario;
    await ctx.plataforma(async (tx) => {
      if (ctx.deps.rateLimit) await zerarFalhas(tx, chave);
      if (anterior) await revogarSessao(tx, anterior.sessaoId, ctx.agora);
      await iniciarSessao(ctx, tx, u, ctx.origem);
      await auditar(
        tx,
        {
          usuarioId: u.id,
          acao: 'auth.entrar',
          entidade: 'usuario',
          entidadeId: u.id,
          origem: ctx.origem,
        },
        ctx.agora,
      );
    });
    if (u.totpAtivo) return { etapa: 'totp' as const };
    return { etapa: 'ok' as const, usuario: resumoUsuario(u) };
  },

  async auth2fa(ctx) {
    const u = ctx.usuario;
    if (!u.totpAtivo)
      throw falha('estado_invalido', 'A verificação em duas etapas não está ativa.');
    if (u.sessaoDoisFatoresEm) return { etapa: 'ok' as const, usuario: resumoUsuario(u) };
    const { config } = ctx.deps;
    const corpo = ctx.corpo;
    const ok = await ctx.plataforma(async (tx) => {
      const valido =
        'codigo' in corpo
          ? await conferirCodigoTotp(tx, config, u, corpo.codigo, ctx.agora)
          : await usarCodigoRecuperacao(tx, config, u.id, corpo.codigoRecuperacao, ctx.agora);
      if (!valido) return false;
      await marcarDoisFatores(tx, u.sessaoId, ctx.agora);
      await auditar(
        tx,
        {
          usuarioId: u.id,
          acao: 'codigo' in corpo ? 'auth.2fa' : 'auth.2fa_recuperacao',
          entidade: 'usuario',
          entidadeId: u.id,
          origem: ctx.origem,
        },
        ctx.agora,
      );
      return true;
    });
    if (!ok) {
      await ctx.registrarFalha();
      throw falha('codigo_invalido');
    }
    await ctx.zerarFalhas();
    return { etapa: 'ok' as const, usuario: resumoUsuario(u) };
  },

  async authSair(ctx) {
    const u = ctx.usuario;
    await ctx.plataforma((tx) => revogarSessao(tx, u.sessaoId, ctx.agora));
    limparCookieSessao(ctx.reply, ctx.deps.config);
    return { ok: true as const };
  },

  async authSairTodas(ctx) {
    const u = ctx.usuario;
    await ctx.plataforma(async (tx) => {
      await revogarSessoesDoUsuario(tx, u.id, ctx.agora);
      await auditar(
        tx,
        {
          usuarioId: u.id,
          acao: 'auth.sair_todas',
          entidade: 'usuario',
          entidadeId: u.id,
          origem: ctx.origem,
        },
        ctx.agora,
      );
    });
    limparCookieSessao(ctx.reply, ctx.deps.config);
    return { ok: true as const };
  },

  async authRecuperar(ctx) {
    const { config } = ctx.deps;
    const token = gerarToken(32);
    await ctx.plataforma(async (tx) => {
      const u = await buscarUsuarioPorEmail(tx, ctx.corpo.email);
      if (!u) return;
      // Um pedido novo invalida os links anteriores ainda não usados.
      await tx
        .update(tokensSenha)
        .set({ usadoEm: ctx.agora })
        .where(and(eq(tokensSenha.usuarioId, u.id), isNull(tokensSenha.usadoEm)));
      await tx.insert(tokensSenha).values({
        usuarioId: u.id,
        tokenHash: hashToken(config, token),
        expiraEm: new Date(ctx.agora.getTime() + VALIDADE_TOKEN_SENHA_MS),
        criadoEm: ctx.agora,
      });
      await enfileirarEmail(
        tx,
        u.email,
        emailRecuperacao({
          appUrl: config.appUrl,
          nome: u.nome,
          link: `${config.appUrl}/recuperar/${token}`,
        }),
        ctx.agora,
      );
    });
    // Sempre a mesma resposta (R1-08).
    return { ok: true as const };
  },

  async authCadastrar(ctx) {
    await ctx.plataforma((tx) => cadastrar(tx, ctx.deps.config, ctx.corpo, ctx.origem, ctx.agora));
    // Sempre a mesma resposta (R1-08).
    return { ok: true as const };
  },

  async authRedefinir(ctx) {
    const { config } = ctx.deps;
    const { token, senha } = ctx.corpo;
    const alvo = await ctx.plataforma(async (tx) => {
      const [t] = await tx
        .select({ id: tokensSenha.id, usuario: usuarios })
        .from(tokensSenha)
        .innerJoin(usuarios, eq(usuarios.id, tokensSenha.usuarioId))
        .where(
          and(
            eq(tokensSenha.tokenHash, hashToken(config, token)),
            isNull(tokensSenha.usadoEm),
            gt(tokensSenha.expiraEm, ctx.agora),
            isNull(usuarios.anonimizadoEm),
          ),
        )
        .limit(1);
      return t ?? null;
    });
    if (!alvo) throw falha('token_invalido');
    const problema = problemaNaSenha(senha, alvo.usuario);
    if (problema) throw falha('validacao', problema, { senha: problema });
    const hash = await gerarHashSenha(senha);
    const ok = await ctx.plataforma(async (tx) => {
      const usado = await tx
        .update(tokensSenha)
        // O link foi enviado ao e-mail da conta: usá-lo confirma o endereço.
        .set({ usadoEm: ctx.agora, expiraEm: EMAIL_CONFIRMADO_ATE })
        .where(and(eq(tokensSenha.id, alvo.id), isNull(tokensSenha.usadoEm)))
        .returning({ id: tokensSenha.id });
      if (usado.length !== 1) return false;
      await tx
        .update(usuarios)
        .set({ senhaHash: hash, emailConfirmadoEm: alvo.usuario.emailConfirmadoEm ?? ctx.agora })
        .where(eq(usuarios.id, alvo.usuario.id));
      await revogarSessoesDoUsuario(tx, alvo.usuario.id, ctx.agora);
      // Na primeira senha (cadastro ou convite) não há mudança para avisar.
      if (alvo.usuario.senhaHash)
        await enfileirarEmail(
          tx,
          alvo.usuario.email,
          emailSenhaAlterada({ appUrl: config.appUrl, nome: alvo.usuario.nome, quando: ctx.agora }),
          ctx.agora,
        );
      await auditar(
        tx,
        {
          usuarioId: alvo.usuario.id,
          acao: 'auth.senha_redefinida',
          entidade: 'usuario',
          entidadeId: alvo.usuario.id,
          origem: ctx.origem,
        },
        ctx.agora,
      );
      return true;
    });
    if (!ok) throw falha('token_invalido');
    await ctx.plataforma((tx) => zerarFalhas(tx, chaveLoginConta(config, alvo.usuario.email)));
    return { ok: true as const };
  },

  async authConviteInfo(ctx) {
    const { config } = ctx.deps;
    const c = await ctx.plataforma(async (tx) => {
      const [c] = await tx
        .select({
          condominioNome: condominios.nomeFantasia,
          nome: convites.nome,
          papel: convites.papel,
          expiraEm: convites.expiraEm,
          envio: convites.envio,
        })
        .from(convites)
        .innerJoin(condominios, eq(condominios.id, convites.condominioId))
        .where(
          and(
            eq(convites.tokenHash, hashToken(config, ctx.params.token)),
            eq(convites.status, 'pendente'),
            gt(convites.expiraEm, ctx.agora),
          ),
        )
        .limit(1);
      return c ?? null;
    });
    if (!c) throw falha('token_invalido');
    return {
      condominioNome: c.condominioNome,
      nome: c.nome,
      papel: c.papel as never,
      expiraEm: c.expiraEm.toISOString(),
      confirmarEmail: c.envio === 'manual',
    };
  },

  async authConviteAceitar(ctx) {
    const { config } = ctx.deps;
    const e = ctx.corpo;
    const tokenHash = hashToken(config, e.token);
    const convite = await ctx.plataforma(async (tx) => {
      const [c] = await tx
        .select()
        .from(convites)
        .where(
          and(
            eq(convites.tokenHash, tokenHash),
            eq(convites.status, 'pendente'),
            gt(convites.expiraEm, ctx.agora),
          ),
        )
        .limit(1);
      if (!c) return null;
      const existente = c.email ? await buscarUsuarioPorEmail(tx, c.email) : null;
      return { c, existente };
    });
    if (!convite) throw falha('token_invalido');
    const { c, existente } = convite;
    if (!c.email)
      throw falha(
        'estado_invalido',
        'Este convite não tem e-mail cadastrado. Peça ao condomínio um novo convite com e-mail.',
      );
    // Link manual: quem tem o link não provou ser dono do e-mail. Conta nova nasce sem senha e
    // só entra pelo link enviado a esse e-mail (D52).
    const confirmarEmail = c.envio === 'manual' && !existente;
    let novoHash: string | null = null;
    if (existente) {
      // Conta já existe: o convite só acrescenta o papel; a senha informada precisa ser a da
      // conta (o convite nunca troca a senha de alguém).
      // O mesmo bloqueio por conta do login vale aqui (o token não abre atalho para adivinhar a senha).
      const chave = chaveLoginConta(config, existente.email);
      if (ctx.deps.rateLimit && (await ctx.plataforma((tx) => bloqueioAtivo(tx, chave, ctx.agora))))
        throw falha('conta_bloqueada');
      if (!e.senha || !(await conferirSenha(existente.senhaHash, e.senha))) {
        if (ctx.deps.rateLimit)
          await ctx.plataforma((tx) => registrarFalha(tx, chave, LIMITE_LOGIN_CONTA, ctx.agora));
        throw falha('credenciais_invalidas');
      }
    } else if (!confirmarEmail) {
      if (!e.senha) throw falha('validacao', 'Crie uma senha.', { senha: 'Crie uma senha.' });
      const problema = problemaNaSenha(e.senha, { email: c.email, nome: e.nome });
      if (problema) throw falha('validacao', problema, { senha: problema });
      novoHash = await gerarHashSenha(e.senha);
    }
    const usuario = await ctx.plataforma(async (tx) => {
      // Uso único: só um aceite muda o status de 'pendente'.
      const marcado = await tx
        .update(convites)
        .set({ status: 'aceito', aceitoEm: ctx.agora })
        .where(and(eq(convites.id, c.id), eq(convites.status, 'pendente')))
        .returning({ id: convites.id });
      if (marcado.length !== 1) return null;
      let u: Usuario;
      if (existente) {
        u = existente;
        if (!u.termosAceitosEm)
          await tx
            .update(usuarios)
            .set({ termosAceitosEm: ctx.agora })
            .where(eq(usuarios.id, u.id));
      } else {
        const id = uuidv7(ctx.agora.getTime());
        let cpfHash: string | null = null;
        let cpfCifrado: string | null = null;
        if (e.cpf) {
          const h = hashCpf(config, e.cpf);
          const [dono] = await tx
            .select({ id: usuarios.id })
            .from(usuarios)
            .where(eq(usuarios.cpfHash, h))
            .limit(1);
          // CPF já usado por outra conta: não grava e não revela (R1-08); fica na auditoria.
          if (!dono) {
            cpfHash = h;
            cpfCifrado = cifrar(config, e.cpf, `cpf:${id}`);
          }
        }
        const [novo] = await tx
          .insert(usuarios)
          .values({
            id,
            nome: e.nome,
            email: c.email!,
            telefone: e.telefone ?? c.telefone ?? null,
            senhaHash: novoHash,
            cpfHash,
            cpfCifrado,
            termosAceitosEm: ctx.agora,
            criadoEm: ctx.agora,
          })
          .returning();
        u = novo!;
        if (e.cpf && !cpfHash) {
          await auditar(
            tx,
            {
              usuarioId: u.id,
              acao: 'convite.cpf_ja_cadastrado',
              entidade: 'usuario',
              entidadeId: u.id,
            },
            ctx.agora,
          );
        }
      }
      await tx.update(convites).set({ aceitoPor: u.id }).where(eq(convites.id, c.id));
      await tx
        .insert(membros)
        .values({
          condominioId: c.condominioId,
          usuarioId: u.id,
          papel: c.papel,
          unidadeId: c.unidadeId,
          subtipo: c.subtipo,
          ativo: true,
        })
        .onConflictDoUpdate({
          target: [membros.condominioId, membros.usuarioId, membros.papel, membros.unidadeId],
          set: { ativo: true, subtipo: c.subtipo, atualizadoEm: ctx.agora },
        });
      await auditar(
        tx,
        {
          condominioId: c.condominioId,
          usuarioId: u.id,
          acao: 'convite.aceito',
          entidade: 'convite',
          entidadeId: c.id,
          depois: { papel: c.papel, unidadeId: c.unidadeId },
          origem: ctx.origem,
        },
        ctx.agora,
      );
      if (confirmarEmail) {
        const token = gerarToken(32);
        await tx.insert(tokensSenha).values({
          usuarioId: u.id,
          tokenHash: hashToken(config, token),
          expiraEm: new Date(ctx.agora.getTime() + VALIDADE_CADASTRO_MS),
          criadoEm: ctx.agora,
        });
        const { appUrl } = config;
        await enfileirarEmail(
          tx,
          u.email,
          emailCadastro({ appUrl, link: `${appUrl}/cadastro/${token}` }),
          ctx.agora,
        );
        return u;
      }
      if (ctx.req.usuario) await revogarSessao(tx, ctx.req.usuario.sessaoId, ctx.agora);
      await iniciarSessao(ctx, tx, u, ctx.origem);
      return u;
    });
    if (!usuario) throw falha('token_invalido');
    if (confirmarEmail) return { etapa: 'email' as const };
    if (usuario.totpAtivo) return { etapa: 'totp' as const };
    return { etapa: 'ok' as const, usuario: resumoUsuario(usuario) };
  },

  async authReautenticar(ctx) {
    const u = ctx.usuario;
    const { config } = ctx.deps;
    const { senha, codigo } = ctx.corpo;
    const senhaOk = await conferirSenha(u.senhaHash, senha);
    let ok = senhaOk;
    if (ok && u.totpAtivo) {
      ok =
        !!codigo &&
        (await ctx.plataforma((tx) => conferirCodigoTotp(tx, config, u, codigo, ctx.agora)));
    }
    if (!ok) {
      await ctx.registrarFalha();
      if (!senhaOk) throw falha('credenciais_invalidas', 'Senha incorreta.');
      throw falha('codigo_invalido');
    }
    await ctx.plataforma(async (tx) => {
      await marcarReautenticado(tx, u.sessaoId, ctx.agora);
      await auditar(
        tx,
        {
          usuarioId: u.id,
          acao: 'auth.reautenticar',
          entidade: 'usuario',
          entidadeId: u.id,
          origem: ctx.origem,
        },
        ctx.agora,
      );
    });
    await ctx.zerarFalhas();
    return { validoAte: new Date(ctx.agora.getTime() + VALIDADE_REAUTENTICACAO_MS).toISOString() };
  },
};
