/**
 * Conta do usuário (PRD §5.1, §14.7): `/me`, preferências, exportação e exclusão LGPD, 2FA.
 */
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { schema } from '@kondify/db';
import { limparCookieSessao } from '../http/cookies.js';
import { falha } from '../http/erros.js';
import type { Handlers } from '../http/registrar.js';
import { anonimizarAuditoria, auditar } from '../servicos/auditoria.js';
import {
  codigosRestantes,
  conferirCodigoTotp,
  doisFatoresObrigatorio,
  gerarCodigosRecuperacao,
  lerPreferencias,
  membrosDoUsuario,
  montarMe,
  usuarioPublico,
} from '../servicos/auth.js';
import {
  email2faAtivado,
  email2faDesativado,
  emailCodigosNovos,
  emailContaExcluida,
  emailSenhaAlterada,
} from '@kondify/shared/emails';
import { enfileirarEmail } from '../servicos/authEmail.js';
import { recusarNaDemo } from '../servicos/demo.js';
import { conferirSenha, gerarHashSenha, problemaNaSenha } from '../servicos/senhas.js';
import { marcarDoisFatores, revogarSessoesDoUsuario } from '../servicos/sessao.js';
import { cifrarSegredoTotp, gerarSegredoTotp, uriTotp } from '../servicos/totp.js';
import { apagar } from '../http/banco.js';

const {
  condominios,
  usuarios,
  membros,
  sessoes,
  registrosAcesso,
  notificacoes,
  inscricoesPush,
  auditoria,
  tokensSenha,
  codigosRecuperacao,
} = schema;

export const handlersMe: Handlers = {
  async me(ctx) {
    return ctx.plataforma((tx) => montarMe(tx, ctx.deps.config, ctx.usuario));
  },

  async meAtualizar(ctx) {
    const u = ctx.usuario;
    const e = ctx.corpo;
    let senhaHash: string | undefined;
    if (e.novaSenha) {
      recusarNaDemo(u.email, 'trocar a senha, porque ela é compartilhada');
      if (!(await conferirSenha(u.senhaHash, e.senhaAtual ?? '')))
        throw falha('credenciais_invalidas', 'A senha atual não confere.', {
          senhaAtual: 'A senha atual não confere.',
        });
      const problema = problemaNaSenha(e.novaSenha, { email: u.email, nome: e.nome ?? u.nome });
      if (problema) throw falha('validacao', problema, { novaSenha: problema });
      senhaHash = await gerarHashSenha(e.novaSenha);
    }
    const resposta = await ctx.plataforma(async (tx) => {
      const mudancas: Partial<typeof usuarios.$inferInsert> = {};
      if (e.nome !== undefined) mudancas.nome = e.nome;
      if (e.telefone !== undefined) mudancas.telefone = e.telefone;
      if (senhaHash) mudancas.senhaHash = senhaHash;
      if (Object.keys(mudancas).length) {
        await tx.update(usuarios).set(mudancas).where(eq(usuarios.id, u.id));
        await auditar(
          tx,
          {
            usuarioId: u.id,
            acao: senhaHash ? 'conta.senha_alterada' : 'conta.atualizada',
            entidade: 'usuario',
            entidadeId: u.id,
            antes: { nome: u.nome, telefone: u.telefone },
            depois: {
              nome: e.nome ?? u.nome,
              telefone: e.telefone === undefined ? u.telefone : e.telefone,
            },
            origem: ctx.origem,
          },
          ctx.agora,
        );
      }
      if (senhaHash) {
        await revogarSessoesDoUsuario(tx, u.id, ctx.agora, u.sessaoId);
        await enfileirarEmail(
          tx,
          u.email,
          emailSenhaAlterada({
            appUrl: ctx.deps.config.appUrl,
            nome: e.nome ?? u.nome,
            quando: ctx.agora,
          }),
          ctx.agora,
        );
      }
      const [atual] = await tx.select().from(usuarios).where(eq(usuarios.id, u.id));
      return montarMe(tx, ctx.deps.config, { ...u, ...atual! });
    });
    return resposta;
  },

  async meExportar(ctx) {
    const u = ctx.usuario;
    const { config } = ctx.deps;
    const dados = await ctx.plataforma(async (tx) => {
      const [atual] = await tx.select().from(usuarios).where(eq(usuarios.id, u.id));
      const sess = await tx
        .select({
          criadoEm: sessoes.criadoEm,
          ultimoUsoEm: sessoes.ultimoUsoEm,
          ip: sessoes.ip,
          userAgent: sessoes.userAgent,
          revogadaEm: sessoes.revogadaEm,
        })
        .from(sessoes)
        .where(eq(sessoes.usuarioId, u.id))
        .orderBy(desc(sessoes.criadoEm))
        .limit(200);
      const acessos = await tx
        .select({ ip: registrosAcesso.ip, porta: registrosAcesso.porta, em: registrosAcesso.em })
        .from(registrosAcesso)
        .where(eq(registrosAcesso.usuarioId, u.id))
        .orderBy(desc(registrosAcesso.em))
        .limit(1000);
      const notifs = await tx
        .select({
          categoria: notificacoes.categoria,
          canal: notificacoes.canal,
          titulo: notificacoes.titulo,
          criadoEm: notificacoes.criadoEm,
        })
        .from(notificacoes)
        .where(eq(notificacoes.usuarioId, u.id))
        .orderBy(desc(notificacoes.criadoEm))
        .limit(1000);
      const acoes = await tx
        .select({
          acao: auditoria.acao,
          entidade: auditoria.entidade,
          condominioId: auditoria.condominioId,
          ip: auditoria.ip,
          em: auditoria.em,
        })
        .from(auditoria)
        .where(eq(auditoria.usuarioId, u.id))
        .orderBy(desc(auditoria.em))
        .limit(2000);
      const push = await tx
        .select({ criadoEm: inscricoesPush.criadoEm })
        .from(inscricoesPush)
        .where(eq(inscricoesPush.usuarioId, u.id));
      return {
        usuario: usuarioPublico(atual!, config),
        preferencias: lerPreferencias(atual!.preferencias),
        membros: await membrosDoUsuario(tx, u.id),
        sessoes: sess,
        registrosAcesso: acessos,
        notificacoes: notifs,
        auditoria: acoes,
        inscricoesPush: push.length,
      };
    });
    await ctx.plataforma((tx) =>
      auditar(
        tx,
        {
          usuarioId: u.id,
          acao: 'lgpd.exportar',
          entidade: 'usuario',
          entidadeId: u.id,
          origem: ctx.origem,
        },
        ctx.agora,
      ),
    );
    return { geradoEm: ctx.agora.toISOString(), dados: JSON.parse(JSON.stringify(dados)) };
  },

  async meExcluir(ctx) {
    const u = ctx.usuario;
    recusarNaDemo(u.email, 'excluir a conta, porque ela é compartilhada');
    if (!(await conferirSenha(u.senhaHash, ctx.corpo.senha)))
      throw falha('credenciais_invalidas', 'Senha incorreta.');
    await ctx.plataforma(async (tx) => {
      // Mesma trava de travarMembros: uma troca de síndico simultânea não deixa o condomínio sem um.
      await tx
        .select({ id: condominios.id })
        .from(condominios)
        .where(
          inArray(
            condominios.id,
            tx
              .select({ id: membros.condominioId })
              .from(membros)
              .where(and(eq(membros.usuarioId, u.id), eq(membros.ativo, true))),
          ),
        )
        .orderBy(asc(condominios.id))
        .for('no key update');
      const [sindico] = await tx
        .select({ id: membros.id })
        .from(membros)
        .where(
          and(eq(membros.usuarioId, u.id), eq(membros.papel, 'sindico'), eq(membros.ativo, true)),
        )
        .limit(1);
      if (sindico)
        throw falha(
          'estado_invalido',
          'Você é síndico de um condomínio. Transfira a função antes de excluir a conta.',
        );
      const pessoais = [u.nome, u.email, u.telefone].filter((t): t is string => !!t);
      // Último e-mail para o endereço; o worker apaga o payload depois de enviar.
      await enfileirarEmail(
        tx,
        u.email,
        emailContaExcluida({ appUrl: ctx.deps.config.appUrl, nome: u.nome, quando: ctx.agora }),
        ctx.agora,
      );
      await tx
        .update(usuarios)
        .set({
          nome: 'Usuário removido',
          email: `removido-${u.id}@anonimizado.invalid`,
          telefone: null,
          cpfHash: null,
          cpfCifrado: null,
          senhaHash: null,
          totpSegredoCifrado: null,
          totpAtivo: false,
          totpAtivadoEm: null,
          preferencias: {},
          anonimizadoEm: ctx.agora,
        })
        .where(eq(usuarios.id, u.id));
      await tx.update(membros).set({ ativo: false }).where(eq(membros.usuarioId, u.id));
      await apagar(tx, inscricoesPush).where(eq(inscricoesPush.usuarioId, u.id));
      // Os avisos guardam título e corpo com dados pessoais (LGPD).
      await apagar(tx, notificacoes).where(eq(notificacoes.usuarioId, u.id));
      await apagar(tx, tokensSenha).where(eq(tokensSenha.usuarioId, u.id));
      await apagar(tx, codigosRecuperacao).where(eq(codigosRecuperacao.usuarioId, u.id));
      await tx
        .update(sessoes)
        .set({ ip: null, userAgent: null, revogadaEm: ctx.agora })
        .where(eq(sessoes.usuarioId, u.id));
      // R1-09: a auditoria também perde IP, porta e as cópias de nome, e-mail e telefone.
      await anonimizarAuditoria(tx, u.id, pessoais);
      await auditar(
        tx,
        { usuarioId: u.id, acao: 'lgpd.conta_excluida', entidade: 'usuario', entidadeId: u.id },
        ctx.agora,
      );
    });
    limparCookieSessao(ctx.reply, ctx.deps.config);
    return { ok: true as const };
  },

  async meNotificacoes(ctx) {
    return lerPreferencias(ctx.usuario.preferencias);
  },

  async meNotificacoesAtualizar(ctx) {
    const u = ctx.usuario;
    await ctx.plataforma((tx) =>
      tx.update(usuarios).set({ preferencias: ctx.corpo }).where(eq(usuarios.id, u.id)),
    );
    return ctx.corpo;
  },

  async me2faStatus(ctx) {
    const u = ctx.usuario;
    return ctx.plataforma(async (tx) => ({
      ativo: u.totpAtivo,
      obrigatorio: await doisFatoresObrigatorio(tx, u),
      codigosRestantes: u.totpAtivo ? await codigosRestantes(tx, u.id) : 0,
    }));
  },

  async me2faIniciar(ctx) {
    const u = ctx.usuario;
    if (u.totpAtivo) throw falha('conflito', 'A verificação em duas etapas já está ativa.');
    const segredo = gerarSegredoTotp();
    await ctx.plataforma((tx) =>
      tx
        .update(usuarios)
        .set({ totpSegredoCifrado: cifrarSegredoTotp(ctx.deps.config, u.id, segredo) })
        .where(and(eq(usuarios.id, u.id), eq(usuarios.totpAtivo, false))),
    );
    return { urlOtpauth: uriTotp(segredo, u.email), segredo };
  },

  async me2faConfirmar(ctx) {
    const u = ctx.usuario;
    if (u.totpAtivo) throw falha('conflito', 'A verificação em duas etapas já está ativa.');
    if (!u.totpSegredoCifrado) throw falha('estado_invalido', 'Comece pela leitura do QR code.');
    const codigos = await ctx.plataforma(async (tx) => {
      if (!(await conferirCodigoTotp(tx, ctx.deps.config, u, ctx.corpo.codigo, ctx.agora)))
        return null;
      await tx
        .update(usuarios)
        .set({ totpAtivo: true, totpAtivadoEm: ctx.agora })
        .where(eq(usuarios.id, u.id));
      await marcarDoisFatores(tx, u.sessaoId, ctx.agora);
      const codigos = await gerarCodigosRecuperacao(tx, ctx.deps.config, u.id, ctx.agora);
      await enfileirarEmail(
        tx,
        u.email,
        email2faAtivado({ appUrl: ctx.deps.config.appUrl, nome: u.nome, quando: ctx.agora }),
        ctx.agora,
      );
      await auditar(
        tx,
        {
          usuarioId: u.id,
          acao: '2fa.ativado',
          entidade: 'usuario',
          entidadeId: u.id,
          origem: ctx.origem,
        },
        ctx.agora,
      );
      return codigos;
    });
    if (!codigos) {
      await ctx.registrarFalha();
      throw falha('codigo_invalido');
    }
    await ctx.zerarFalhas();
    return { codigosRecuperacao: codigos };
  },

  async me2faDesativar(ctx) {
    const u = ctx.usuario;
    if (!u.totpAtivo)
      throw falha('estado_invalido', 'A verificação em duas etapas não está ativa.');
    const senhaOk = await conferirSenha(u.senhaHash, ctx.corpo.senha);
    const resultado = await ctx.plataforma(async (tx) => {
      if (await doisFatoresObrigatorio(tx, u)) return 'obrigatorio' as const;
      if (!senhaOk) return 'falha' as const;
      if (!(await conferirCodigoTotp(tx, ctx.deps.config, u, ctx.corpo.codigo, ctx.agora)))
        return 'falha' as const;
      await tx
        .update(usuarios)
        .set({ totpAtivo: false, totpAtivadoEm: null, totpSegredoCifrado: null })
        .where(eq(usuarios.id, u.id));
      await apagar(tx, codigosRecuperacao).where(eq(codigosRecuperacao.usuarioId, u.id));
      await enfileirarEmail(
        tx,
        u.email,
        email2faDesativado({ appUrl: ctx.deps.config.appUrl, nome: u.nome, quando: ctx.agora }),
        ctx.agora,
      );
      await auditar(
        tx,
        {
          usuarioId: u.id,
          acao: '2fa.desativado',
          entidade: 'usuario',
          entidadeId: u.id,
          origem: ctx.origem,
        },
        ctx.agora,
      );
      return 'ok' as const;
    });
    if (resultado === 'obrigatorio')
      throw falha('proibido', 'A verificação em duas etapas é obrigatória para os seus papéis.');
    if (resultado === 'falha') {
      await ctx.registrarFalha();
      throw falha('codigo_invalido', 'Senha ou código inválido.');
    }
    return { ok: true as const };
  },

  async me2faCodigos(ctx) {
    const u = ctx.usuario;
    if (!u.totpAtivo)
      throw falha('estado_invalido', 'A verificação em duas etapas não está ativa.');
    const codigos = await ctx.plataforma(async (tx) => {
      const c = await gerarCodigosRecuperacao(tx, ctx.deps.config, u.id, ctx.agora);
      await enfileirarEmail(
        tx,
        u.email,
        emailCodigosNovos({ appUrl: ctx.deps.config.appUrl, nome: u.nome, quando: ctx.agora }),
        ctx.agora,
      );
      await auditar(
        tx,
        {
          usuarioId: u.id,
          acao: '2fa.novos_codigos',
          entidade: 'usuario',
          entidadeId: u.id,
          origem: ctx.origem,
        },
        ctx.agora,
      );
      return c;
    });
    return { codigosRecuperacao: codigos };
  },
};
