/** Importação da administradora (PRD §6.3): modelo, pré-visualização e confirmação tudo ou nada. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { eq } from 'drizzle-orm';
import { schema } from '@kondify/db';
import type { Deps } from '../../contexto.js';
import { falha } from '../../http/erros.js';
import type { Handlers } from '../../http/registrar.js';
import { TIPOS_ARQUIVO, caminhoAbsoluto, sha256 } from '../../servicos/arquivos.js';
import { registrar, travarMembros, type Quem } from '../../servicos/condominio.js';
import {
  analisarImportacao,
  modeloCsv,
  type TipoImportacao,
} from '../../servicos/condominioImportacao.js';
import { MAX_BYTES, lerPlanilha } from '../../servicos/condominioPlanilha.js';

const { arquivos, importacoes } = schema;

/** Erros devolvidos na resposta (a contagem de linhas válidas considera todos). */
const MAX_ERROS = 500;

/** Pasta dos modelos: nenhum condomínio usa o UUID zerado. */
const PASTA_MODELOS = '00000000-0000-0000-0000-000000000000';

/** Lê o arquivo do condomínio (RLS) e confere que é o mesmo do upload. */
async function analisarArquivo(
  ctx: Quem & { deps: Deps },
  tipo: TipoImportacao,
  arquivoId: string,
) {
  const [a] = await ctx.tx.select().from(arquivos).where(eq(arquivos.id, arquivoId));
  if (!a) throw falha('validacao', 'Arquivo não encontrado.', { arquivoId: 'Envie de novo.' });
  if (a.tamanho > MAX_BYTES) throw falha('arquivo_grande', 'A planilha pode ter no máximo 5 MB.');
  const conteudo = await readFile(caminhoAbsoluto(ctx.deps.config.arquivosDir, a.caminho)).catch(
    () => null,
  );
  if (!conteudo || sha256(conteudo) !== a.sha256)
    throw falha('arquivo_invalido', 'O arquivo não está mais disponível. Envie de novo.');
  return analisarImportacao(ctx, tipo, lerPlanilha(conteudo, a.tipoMime));
}

export const handlersImportacao: Handlers = {
  async importacaoModelo(ctx) {
    const { tipo } = ctx.params;
    const conteudo = modeloCsv(tipo);
    // O nome vem do conteúdo: cada modelo ocupa um arquivo só e uma versão nova ganha outro nome.
    const h = createHash('sha256').update(conteudo).digest('hex');
    const nome = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
    const caminho = `${PASTA_MODELOS}/${nome}.csv`;
    const destino = caminhoAbsoluto(ctx.deps.config.arquivosDir, caminho);
    await mkdir(dirname(destino), { recursive: true, mode: 0o750 });
    await writeFile(destino, conteudo, { flag: 'wx', mode: 0o640 }).catch(
      (e: { code?: string }) => {
        if (e.code !== 'EEXIST') throw e;
      },
    );
    return { caminho, nome: `modelo-${tipo}.csv`, tipo: TIPOS_ARQUIVO.csv.mime };
  },

  async importacaoPreview(ctx) {
    const { tipo, arquivoId } = ctx.corpo;
    const r = await analisarArquivo(ctx, tipo, arquivoId);
    const resumo = { totalLinhas: r.totalLinhas, linhasValidas: r.linhasValidas };
    const [i] = await ctx.tx
      .insert(importacoes)
      .values({
        condominioId: ctx.condominio.id,
        tipo,
        arquivoId,
        resumo,
        criadoPor: ctx.usuario.id,
        criadoEm: ctx.agora,
      })
      .returning({ id: importacoes.id });
    return {
      id: i!.id,
      tipo,
      status: 'pre_visualizada' as const,
      ...resumo,
      erros: r.erros.slice(0, MAX_ERROS),
      amostra: r.amostra,
    };
  },

  async importacaoConfirmar(ctx) {
    // A trava também serializa duas confirmações da mesma planilha (ou de planilhas repetidas).
    await travarMembros(ctx);
    const [i] = await ctx.tx.select().from(importacoes).where(eq(importacoes.id, ctx.params.id));
    if (!i) throw falha('nao_encontrado');
    if (i.status !== 'pre_visualizada')
      throw falha('estado_invalido', 'Esta importação já foi confirmada ou descartada.');
    const r = await analisarArquivo(ctx, i.tipo as TipoImportacao, i.arquivoId);
    if (r.erros.length)
      throw falha(
        'conflito',
        'A planilha tem erros e nada foi gravado. Corrija e faça uma nova pré-visualização.',
      );
    const gravados = await r.gravar();
    await ctx.tx
      .update(importacoes)
      .set({ status: 'confirmada', resumo: { totalLinhas: r.totalLinhas, gravados } })
      .where(eq(importacoes.id, i.id));
    await registrar(ctx, 'importacao.confirmada', 'importacao', i.id, null, {
      tipo: i.tipo,
      arquivoId: i.arquivoId,
      gravados,
    });
    return { id: i.id, gravados };
  },
};
