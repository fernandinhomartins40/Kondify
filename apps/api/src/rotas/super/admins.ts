/**
 * Administradores da plataforma (A14). Promover exige conta ativa com e-mail confirmado e encerra
 * as sessões dela; remover nunca tira o próprio nem o último, mesmo com pedidos simultâneos
 * (todas as linhas de superadmin são travadas antes da contagem).
 */
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { falha } from '../../http/erros.js';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import { emailConfirmado } from '../../servicos/cadastro.js';
import { alertarSuperadmins } from '../../servicos/plataforma.js';
import { revogarSessoesDoUsuario } from '../../servicos/sessao.js';
import { auditarSuper, isoSql } from './comum.js';

const { usuarios } = schema;
type Admin = SaidaHandler<'superAdmins'>['itens'][number];

const ultimoAcesso = isoSql(sql`(select max(s.ultimo_uso_em) from sessoes s
  where s.usuario_id = ${usuarios.id})`);

async function listar(tx: Transacao, eu: string, id?: string): Promise<Admin[]> {
  const linhas = await tx
    .select({
      id: usuarios.id,
      nome: usuarios.nome,
      email: usuarios.email,
      totpAtivo: usuarios.totpAtivo,
      ultimoAcessoEm: ultimoAcesso,
    })
    .from(usuarios)
    .where(
      and(
        eq(usuarios.papelPlataforma, 'superadmin'),
        isNull(usuarios.anonimizadoEm),
        id ? eq(usuarios.id, id) : undefined,
      ),
    )
    .orderBy(asc(usuarios.nome));
  return linhas.map((l) => ({
    ...l,
    euMesmo: l.id === eu,
  }));
}

export const handlersSuperAdmins: Handlers = {
  async superAdmins(ctx) {
    return { itens: await listar(ctx.tx, ctx.usuario.id) };
  },

  async superAdminPromover(ctx) {
    const { email, motivo } = ctx.corpo;
    const [u] = await ctx.tx
      .select()
      .from(usuarios)
      .where(sql`lower(${usuarios.email}) = ${email}`)
      .for('update');
    const ativa =
      u && !u.anonimizadoEm && u.senhaHash && !(u.bloqueadoAte && u.bloqueadoAte > ctx.agora);
    if (!u || !ativa)
      throw falha(
        'estado_invalido',
        'Não há conta ativa com este e-mail. Peça para a pessoa se cadastrar primeiro.',
      );
    if (!(await emailConfirmado(ctx.tx, u.id)))
      throw falha(
        'estado_invalido',
        'O e-mail desta conta ainda não foi confirmado. A pessoa precisa criar a senha pelo link do e-mail.',
      );
    if (u.papelPlataforma !== 'superadmin') {
      await ctx.tx
        .update(usuarios)
        .set({ papelPlataforma: 'superadmin', atualizadoEm: ctx.agora })
        .where(eq(usuarios.id, u.id));
      // A próxima entrada já carrega o papel novo e passa pelo 2FA do painel.
      await revogarSessoesDoUsuario(ctx.tx, u.id, ctx.agora);
      await auditarSuper(ctx, 'superadmin_promovido', 'usuario', u.id, {
        antes: { papel: u.papelPlataforma },
        depois: { papel: 'superadmin', motivo },
      });
      await alertarSuperadmins(
        ctx.tx,
        ctx.deps.config,
        {
          categoria: 'superadmin',
          chave: `promovido:${u.id}`,
          titulo: 'Novo superadmin',
          texto: `${u.nome} agora é superadmin do Kondify. Se você não reconhece esta mudança, remova o acesso em Administradores.`,
          caminho: '/super/administradores',
        },
        ctx.agora,
      );
    }
    return (await listar(ctx.tx, ctx.usuario.id, u.id))[0]!;
  },

  async superAdminRemover(ctx) {
    const { id } = ctx.params;
    if (id === ctx.usuario.id)
      throw falha('estado_invalido', 'Você não pode remover o próprio acesso de superadmin.');
    // Trava todos: dois pedidos ao mesmo tempo não removem os dois últimos.
    const admins = await ctx.tx
      .select({ id: usuarios.id, nome: usuarios.nome })
      .from(usuarios)
      .where(and(eq(usuarios.papelPlataforma, 'superadmin'), isNull(usuarios.anonimizadoEm)))
      .orderBy(asc(usuarios.id))
      .for('update');
    const alvo = admins.find((a) => a.id === id);
    if (!alvo) throw falha('nao_encontrado');
    if (admins.length <= 1)
      throw falha('estado_invalido', 'O último superadmin não pode ser removido.');
    await ctx.tx
      .update(usuarios)
      .set({ papelPlataforma: 'usuario', atualizadoEm: ctx.agora })
      .where(eq(usuarios.id, id));
    await revogarSessoesDoUsuario(ctx.tx, id, ctx.agora);
    await auditarSuper(ctx, 'superadmin_removido', 'usuario', id, {
      antes: { papel: 'superadmin' },
      depois: { papel: 'usuario', motivo: ctx.corpo.motivo },
    });
    await alertarSuperadmins(
      ctx.tx,
      ctx.deps.config,
      {
        categoria: 'superadmin',
        chave: `removido:${id}`,
        titulo: 'Superadmin removido',
        texto: `${alvo.nome} deixou de ser superadmin do Kondify.`,
        caminho: '/super/administradores',
      },
      ctx.agora,
    );
    return { ok: true as const };
  },
};
