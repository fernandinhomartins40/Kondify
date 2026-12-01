/** Código, assinatura e verificação pública (PRD §9.5). As regras ficam em servicos/assinatura.ts. */
import { and, eq } from 'drizzle-orm';
import { comCondominio, schema, type Transacao } from '@kondify/db';
import { emailCodigoAssinatura } from '@kondify/shared/emails';
import type { Deps, UsuarioSessao } from '../../contexto.js';
import { falha } from '../../http/erros.js';
import { exigir2fa } from '../../http/guardas.js';
import type { Handlers } from '../../http/registrar.js';
import {
  assinarDocumento,
  criarCodigo,
  lerVerificacao,
  mascararEmail,
  responderVerificacao,
} from '../../servicos/assinatura.js';
import { doisFatoresObrigatorio } from '../../servicos/auth.js';
import { enfileirarEmail } from '../../servicos/authEmail.js';

const { documentoSignatarios } = schema;

interface Ctx {
  deps: Deps;
  usuario: UsuarioSessao;
  params: { id: string };
  plataforma<T>(fn: (tx: Transacao) => Promise<T>): Promise<T>;
}

/**
 * A rota não tem condomínio no cabeçalho: ele vem do documento, e só se a pessoa for signatária.
 * Daí em diante tudo roda com o RLS desse condomínio. Quem saiu do condomínio ainda pode assinar o
 * que ficou pendente (o presidente da mesa, por exemplo).
 */
async function condominioDoDocumento(ctx: Ctx): Promise<string> {
  const { linha, exige2fa } = await ctx.plataforma(async (tx) => {
    const [linha] = await tx
      .select({ condominioId: documentoSignatarios.condominioId })
      .from(documentoSignatarios)
      .where(
        and(
          eq(documentoSignatarios.documentoId, ctx.params.id),
          eq(documentoSignatarios.usuarioId, ctx.usuario.id),
        ),
      );
    return { linha, exige2fa: !!linha && (await doisFatoresObrigatorio(tx, ctx.usuario)) };
  });
  if (!linha) throw falha('nao_encontrado');
  if (exige2fa) exigir2fa(ctx.usuario);
  return linha.condominioId;
}

export const handlersAssinatura: Handlers = {
  async assinarCodigo(ctx) {
    const { deps, usuario } = ctx;
    const condominioId = await condominioDoDocumento(ctx);
    if (ctx.corpo.canal !== 'email')
      throw falha(
        'estado_invalido',
        'O código por WhatsApp ainda não está disponível. Use o e-mail.',
      );
    // O e-mail entra na mesma transação do código: sem um, não existe o outro.
    const c = await comCondominio(deps.db, { condominioId, usuarioId: usuario.id }, async (tx) => {
      const c = await criarCodigo(tx, deps.config, ctx.params.id, usuario.id, () =>
        deps.relogio.agora(),
      );
      await enfileirarEmail(
        tx,
        usuario.email,
        emailCodigoAssinatura({
          appUrl: deps.config.appUrl,
          nome: usuario.nome,
          documento: c.titulo,
          codigo: c.codigo,
        }),
        deps.relogio.agora(),
        { condominioId },
      );
      return c;
    });
    return { enviadoPara: mascararEmail(usuario.email), expiraEm: c.expiraEm.toISOString() };
  },

  async assinar(ctx) {
    const { deps, usuario } = ctx;
    const condominioId = await condominioDoDocumento(ctx);
    const r = await comCondominio(deps.db, { condominioId, usuarioId: usuario.id }, (tx) =>
      assinarDocumento(
        tx,
        deps.config,
        ctx.params.id,
        { usuario, origem: ctx.origem, userAgent: ctx.req.headers['user-agent'] ?? null },
        ctx.corpo,
        () => deps.relogio.agora(),
      ),
    );
    if (r === 'errado') await ctx.registrarFalha();
    if (typeof r === 'string') throw falha('codigo_invalido');
    return {
      id: r.id,
      documentoId: r.documentoId,
      codigoVerificacao: r.codigoVerificacao,
      assinadoEm: r.assinadoEm.toISOString(),
    };
  },

  async verificar(ctx) {
    ctx.reply.header('cache-control', 'no-store');
    const v = await ctx.plataforma((tx) => lerVerificacao(tx, ctx.params.codigo));
    if (!v) throw falha('nao_encontrado', 'Nenhum documento foi encontrado com este código.');
    return responderVerificacao(ctx.deps.config, v);
  },
};
