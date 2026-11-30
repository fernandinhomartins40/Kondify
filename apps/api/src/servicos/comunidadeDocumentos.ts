/** Quem vê cada documento (PRD §3, §10.6) e a publicação de documentos e versões. */
import { and, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { COMUNIDADE, CONTABIL, LEITURA_FINANCEIRA, OPERACAO } from '@kondify/shared';
import type { ContextoCondominio } from '../contexto.js';
import { falha } from '../http/erros.js';
import { exigirMeusArquivos } from './comunidadeArquivos.js';
import { tem } from './condominio.js';

const { documentoSignatarios, documentos, prestacoesContas } = schema;

interface Leitor {
  tx: Transacao;
  condominio: ContextoCondominio;
  usuario: { id: string };
}

/** O porteiro não vê dado financeiro (PRD §3): dos públicos, só as regras do condomínio. */
const PASTAS_PORTEIRO = ['convencao', 'regimento'];

/**
 * Filtro de visibilidade (undefined = tudo):
 * - `gestao`: só quem opera o condomínio (inclui o nada consta, que é de uma unidade);
 * - `conselho`: também quem lê o financeiro;
 * - `publica`: também os moradores.
 * Além disso, quem precisa assinar lê o documento, e o contador, o que ele mesmo enviou.
 */
export function documentosVisiveis(ctx: Leitor): SQL | undefined {
  if (tem(ctx, OPERACAO)) return undefined;
  const regras: (SQL | undefined)[] = [
    sql`exists (select 1 from ${documentoSignatarios}
      where ${documentoSignatarios.documentoId} = ${documentos.id}
        and ${documentoSignatarios.usuarioId} = ${ctx.usuario.id})`,
  ];
  if (tem(ctx, LEITURA_FINANCEIRA))
    regras.push(inArray(documentos.visibilidade, ['publica', 'conselho']));
  else if (tem(ctx, COMUNIDADE)) regras.push(eq(documentos.visibilidade, 'publica'));
  else
    regras.push(
      and(eq(documentos.visibilidade, 'publica'), inArray(documentos.pasta, PASTAS_PORTEIRO)),
    );
  if (tem(ctx, CONTABIL)) regras.push(eq(documentos.criadoPor, ctx.usuario.id));
  return or(...regras);
}

interface NovoDocumento {
  titulo: string;
  pasta: string;
  visibilidade: string;
  arquivoId: string;
  versaoDe?: string | undefined;
}

/** Cria o documento. Uma nova versão é sempre outro registro: a anterior (e a assinada) não muda. */
export async function publicarDocumento(
  ctx: Leitor & { agora: Date },
  { versaoDe, ...dados }: NovoDocumento,
): Promise<string> {
  const [arquivo] = await exigirMeusArquivos(ctx, [dados.arquivoId], 'arquivoId');
  let versao = 1;
  if (versaoDe) {
    const invalida = (mensagem: string) =>
      falha('validacao', mensagem, { versaoDe: 'Versão inválida.' });
    // A trava enfileira duas versões enviadas ao mesmo tempo.
    const [anterior] = await ctx.tx
      .select()
      .from(documentos)
      .where(and(eq(documentos.id, versaoDe), documentosVisiveis(ctx)))
      .for('update');
    if (!anterior) throw invalida('Documento anterior não encontrado.');
    if (anterior.pasta !== dados.pasta)
      throw invalida('A nova versão precisa ficar na mesma pasta do documento.');
    const [prestacao] = await ctx.tx
      .select({ id: prestacoesContas.id })
      .from(prestacoesContas)
      .where(eq(prestacoesContas.documentoId, versaoDe));
    if (prestacao)
      throw falha('estado_invalido', 'Gere a nova versão na própria prestação de contas.');
    const [mais] = await ctx.tx
      .select({ id: documentos.id })
      .from(documentos)
      .where(eq(documentos.versaoDe, versaoDe))
      .limit(1);
    if (mais) throw falha('conflito', 'Já existe uma versão mais nova deste documento.');
    versao = anterior.versao + 1;
  }
  const [d] = await ctx.tx
    .insert(documentos)
    .values({
      ...dados,
      versao,
      versaoDe,
      condominioId: ctx.condominio.id,
      hashSha256: arquivo!.sha256,
      criadoPor: ctx.usuario.id,
      criadoEm: ctx.agora,
    })
    .returning({ id: documentos.id });
  return d!.id;
}
