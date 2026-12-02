/**
 * `POST /arquivos` e `GET /arquivos/:id` (PRD §13.3, D10): upload validado por magic bytes e
 * download autorizado via X-Accel-Redirect. Rodam dentro de `comCondominio` (RLS): um arquivo de
 * outro condomínio simplesmente não existe para a consulta.
 */
import { and, eq, gt, sql } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { falha } from '../http/erros.js';
import type { Handlers } from '../http/registrar.js';
import {
  PAPEIS_LEEM_ARQUIVOS,
  detectarTipo,
  gravarArquivo,
  nomeSeguro,
  sha256,
} from '../servicos/arquivos.js';
import { arquivoRestrito, ehRemessa } from '../servicos/arquivosRestritos.js';
import { ehContaDemo } from '../servicos/demo.js';

const { arquivos } = schema;

const MB = 1024 * 1024;

/**
 * Cotas de envio (D57), conferidas ANTES de gravar no disco: bytes por pessoa nas últimas 24 h e
 * total do condomínio. As contas da demonstração (senha pública, D51) têm cotas bem menores.
 */
export const COTAS_ARQUIVOS = {
  normal: { dia: 300 * MB, condominio: 5 * 1024 * MB },
  demo: { dia: 20 * MB, condominio: 200 * MB },
} as const;

async function exigirCota(
  tx: Transacao,
  quem: { condominioId: string; usuarioId: string; email: string },
  tamanho: number,
  agora: Date,
) {
  const cota = COTAS_ARQUIVOS[ehContaDemo(quem.email) ? 'demo' : 'normal'];
  // Envios do mesmo condomínio em fila: dois em paralelo não passam juntos da cota.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`arquivos:${quem.condominioId}`}, 0))`,
  );
  const desde = new Date(agora.getTime() - 24 * 60 * 60 * 1000);
  const [s] = await tx
    .select({
      total: sql<number>`coalesce(sum(${arquivos.tamanho}), 0)::float8`,
      dia: sql<number>`coalesce(sum(${arquivos.tamanho}) filter (where ${and(
        eq(arquivos.enviadoPor, quem.usuarioId),
        gt(arquivos.criadoEm, desde),
      )}), 0)::float8`,
    })
    .from(arquivos)
    .where(eq(arquivos.condominioId, quem.condominioId));
  if (Number(s!.dia) + tamanho > cota.dia)
    throw falha(
      'arquivo_grande',
      `Você atingiu o limite de ${cota.dia / MB} MB de arquivos enviados em 24 horas. Tente de novo amanhã.`,
    );
  if (Number(s!.total) + tamanho > cota.condominio)
    throw falha(
      'arquivo_grande',
      'O espaço de arquivos deste condomínio acabou. Fale com o suporte do Kondify.',
    );
}

export const handlersArquivos: Handlers = {
  async arquivoEnviar(ctx) {
    const { nomeDeclarado, conteudo } = ctx.arquivo;
    if (conteudo.length === 0) throw falha('validacao', 'O arquivo está vazio.');
    const tipo = detectarTipo(conteudo, nomeDeclarado);
    if (!tipo)
      throw falha(
        'arquivo_invalido',
        'Tipo de arquivo não permitido. Envie PNG, JPEG, WEBP, PDF, XLSX, CSV ou OFX.',
      );
    if (conteudo.length > tipo.limite)
      throw falha(
        'arquivo_grande',
        `O arquivo é maior que o permitido (${Math.round(tipo.limite / (1024 * 1024))} MB para este tipo).`,
      );
    await exigirCota(
      ctx.tx,
      { condominioId: ctx.condominio.id, usuarioId: ctx.usuario.id, email: ctx.usuario.email },
      conteudo.length,
      ctx.agora,
    );
    const caminho = await gravarArquivo(
      ctx.deps.config.arquivosDir,
      ctx.condominio.id,
      conteudo,
      tipo,
    );
    const [a] = await ctx.tx
      .insert(arquivos)
      .values({
        condominioId: ctx.condominio.id,
        nomeOriginal: nomeSeguro(nomeDeclarado, tipo),
        caminho,
        tipoMime: tipo.mime,
        tamanho: conteudo.length,
        sha256: sha256(conteudo),
        enviadoPor: ctx.usuario.id,
        criadoEm: ctx.agora,
      })
      .returning();
    return {
      id: a!.id,
      nome: a!.nomeOriginal,
      tipo: a!.tipoMime,
      tamanho: a!.tamanho,
      criadoEm: a!.criadoEm.toISOString(),
    };
  },

  async arquivoBaixar(ctx) {
    const [a] = await ctx.tx.select().from(arquivos).where(eq(arquivos.id, ctx.params.id)).limit(1);
    if (!a || (await ehRemessa(ctx.tx, a.id))) throw falha('nao_encontrado');
    const papeis = ctx.condominio.papeis;
    let autorizado =
      a.enviadoPor === ctx.usuario.id ||
      (papeis.some((p) => PAPEIS_LEEM_ARQUIVOS.includes(p)) && !(await arquivoRestrito(ctx, a.id)));
    for (const verificar of ctx.deps.verificadoresArquivo) {
      if (autorizado) break;
      autorizado = await verificar(
        ctx.tx,
        { id: a.id, enviadoPor: a.enviadoPor },
        { usuarioId: ctx.usuario.id, papeis },
      );
    }
    // 404 em vez de 403: não confirma a existência do arquivo a quem não pode vê-lo.
    if (!autorizado) throw falha('nao_encontrado');
    return { caminho: a.caminho, nome: a.nomeOriginal, tipo: a.tipoMime };
  },
};
