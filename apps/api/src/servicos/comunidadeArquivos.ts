/** Anexos dos módulos de comunidade (D10). Tudo roda na transação do condomínio (RLS). */
import { inArray } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { falha } from '../http/erros.js';

const { arquivos, remessasCnab } = schema;

type Arquivo = typeof arquivos.$inferSelect;

export const comoRef = (a: Arquivo) => ({
  id: a.id,
  nome: a.nomeOriginal,
  tipo: a.tipoMime,
  tamanho: a.tamanho,
});

/** Referências dos anexos, por id. */
export async function refsDeArquivos(tx: Transacao, ids: string[]) {
  const linhas = ids.length
    ? await tx
        .select()
        .from(arquivos)
        .where(inArray(arquivos.id, [...new Set(ids)]))
    : [];
  const mapa = new Map(linhas.map((a) => [a.id, comoRef(a)]));
  return (lista: unknown) => (lista as string[]).flatMap((id) => mapa.get(id) ?? []);
}

/**
 * Só vale anexar o que a própria pessoa enviou: anexar o arquivo de outra pessoa abriria o acesso
 * a ele. `jaAnexados` são os que o registro já tinha, ao editar.
 */
export async function exigirMeusArquivos(
  ctx: { tx: Transacao; usuario: { id: string } },
  ids: string[],
  campo: string,
  jaAnexados: string[] = [],
): Promise<Arquivo[]> {
  const unicos = [...new Set(ids)];
  if (!unicos.length) return [];
  const linhas = await ctx.tx.select().from(arquivos).where(inArray(arquivos.id, unicos));
  // A remessa CNAB (CPFs) nunca vira anexo, nem se o arquivo for da própria pessoa.
  const remessas = await ctx.tx
    .select({ id: remessasCnab.arquivoId })
    .from(remessasCnab)
    .where(inArray(remessasCnab.arquivoId, unicos));
  const validos = linhas.filter(
    (a) =>
      (a.enviadoPor === ctx.usuario.id || jaAnexados.includes(a.id)) &&
      !remessas.some((r) => r.id === a.id),
  );
  if (validos.length !== unicos.length)
    throw falha('validacao', 'Arquivo não encontrado. Envie o arquivo de novo.', {
      [campo]: 'Arquivo inválido.',
    });
  return validos;
}

export const IMAGENS = ['image/png', 'image/jpeg', 'image/webp'];

/** Fotos: como `exigirMeusArquivos`, e só imagens. */
export async function exigirMinhasFotos(
  ctx: { tx: Transacao; usuario: { id: string } },
  ids: string[],
  campo: string,
): Promise<void> {
  const fotos = await exigirMeusArquivos(ctx, ids, campo);
  if (fotos.some((f) => !IMAGENS.includes(f.tipoMime)))
    throw falha('validacao', 'Envie só fotos (PNG, JPEG ou WEBP).', {
      [campo]: 'Envie uma foto.',
    });
}
