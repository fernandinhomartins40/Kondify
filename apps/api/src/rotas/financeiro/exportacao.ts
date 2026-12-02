/** Exportação mensal ao contador (PRD §7.11): CSV de lançamentos e ZIP com os anexos. */
import { and, asc, between, eq, sql } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { formatarDia, primeiroDiaDaCompetencia, ultimoDiaDaCompetencia } from '@kondify/shared';
import { falha } from '../../http/erros.js';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import { TIPOS_ARQUIVO } from '../../servicos/arquivos.js';
import {
  TIPO_ZIP,
  celulaCsv,
  gravarZip,
  valorCsv,
  type EntradaZip,
} from '../../servicos/financeiroExportacao.js';
import { guardarArquivo, registrarArquivo } from '../../servicos/financeiroPdf.js';
import { registrar } from './comum.js';

const { arquivos, exportacoes, fornecedores, lancamentos, planoContas, remessasCnab } = schema;

const MB = 1024 * 1024;
/** shortcut: o ZIP é gerado na requisição; acima disso, precisa ir para o worker. */
const LIMITE_ANEXOS = 300 * MB;

const COLUNAS = {
  data: 'Data',
  codigo_conta: 'Código da conta',
  conta: 'Conta',
  historico: 'Histórico',
  documento: 'Documento',
  fornecedor: 'Fornecedor',
  tipo: 'Tipo',
  valor: 'Valor',
} as const;
type Coluna = keyof typeof COLUNAS;

function comoResposta(e: typeof exportacoes.$inferSelect): SaidaHandler<'exportacaoObter'> {
  const url = (formato: string) => `/api/exportacoes/${e.id}/arquivo?formato=${formato}`;
  return {
    id: e.id,
    status: e.status as 'pronta',
    urlCsv: e.arquivoCsvId ? url('csv') : null,
    urlZip: e.arquivoZipId ? url('zip') : null,
  };
}

async function obter(tx: Transacao, id: string) {
  const [e] = await tx.select().from(exportacoes).where(eq(exportacoes.id, id));
  if (!e) throw falha('nao_encontrado');
  return e;
}

export const handlersExportacao: Handlers = {
  async exportacaoContador(ctx) {
    const { competencia, incluirAnexos } = ctx.corpo;
    const colunas = [...new Set(ctx.corpo.colunas ?? (Object.keys(COLUNAS) as Coluna[]))];
    const condominioId = ctx.condominio.id;
    const { arquivosDir } = ctx.deps.config;
    const linhas = await ctx.tx
      .select({
        l: lancamentos,
        plano: planoContas,
        fornecedor: fornecedores.nome,
        anexo: arquivos,
      })
      .from(lancamentos)
      .innerJoin(planoContas, eq(planoContas.id, lancamentos.planoContaId))
      .leftJoin(fornecedores, eq(fornecedores.id, lancamentos.fornecedorId))
      // A remessa CNAB tem CPFs: só sai pela rota dela (D59).
      .leftJoin(
        arquivos,
        and(
          eq(arquivos.id, lancamentos.documentoId),
          sql`not exists (select 1 from ${remessasCnab} where ${remessasCnab.arquivoId} = ${arquivos.id})`,
        ),
      )
      .where(
        and(
          eq(lancamentos.condominioId, condominioId),
          between(
            lancamentos.data,
            primeiroDiaDaCompetencia(competencia),
            ultimoDiaDaCompetencia(competencia),
          ),
        ),
      )
      .orderBy(asc(lancamentos.data), asc(lancamentos.id));

    // O número deixa o nome único e igual no CSV e no ZIP; um anexo usado duas vezes entra uma vez.
    const anexos = new Map<string, EntradaZip>();
    let tamanho = 0;
    for (const { anexo } of linhas)
      if (anexo && !anexos.has(anexo.id)) {
        tamanho += anexo.tamanho;
        const numero = String(anexos.size + 1).padStart(4, '0');
        anexos.set(anexo.id, {
          nome: `anexos/${numero}-${anexo.nomeOriginal}`,
          conteudo: { caminho: anexo.caminho },
        });
      }
    if (incluirAnexos && (tamanho > LIMITE_ANEXOS || anexos.size > 5000))
      throw falha('conflito', 'Os anexos deste mês são grandes demais. Exporte sem eles.');

    const csv = [
      colunas.map((c) => celulaCsv(COLUNAS[c])),
      ...linhas.map(({ l, plano, fornecedor, anexo }) => {
        const valores: Record<Coluna, string> = {
          data: celulaCsv(formatarDia(l.data)),
          codigo_conta: celulaCsv(plano.codigo),
          conta: celulaCsv(plano.nome),
          historico: celulaCsv(l.historico),
          documento: celulaCsv(anexo ? anexos.get(anexo.id)!.nome : ''),
          fornecedor: celulaCsv(fornecedor ?? ''),
          tipo: celulaCsv(l.tipo),
          valor: valorCsv(l.tipo === 'receita' ? l.valorCentavos : -l.valorCentavos),
        };
        return colunas.map((c) => valores[c]);
      }),
    ];
    // BOM e ponto e vírgula: abre direto no Excel em português.
    const conteudo = Buffer.from(`\ufeff${csv.map((c) => c.join(';')).join('\r\n')}\r\n`, 'utf8');
    const nome = `lancamentos-${competencia}`;
    const arquivoCsvId = await guardarArquivo(
      ctx.tx,
      arquivosDir,
      condominioId,
      `${nome}.csv`,
      TIPOS_ARQUIVO.csv,
      conteudo,
      ctx.agora,
    );
    let arquivoZipId: string | null = null;
    if (incluirAnexos) {
      const zip = await gravarZip(arquivosDir, condominioId, [
        { nome: `${nome}.csv`, conteudo },
        ...anexos.values(),
      ]).catch((e: NodeJS.ErrnoException) => {
        // Nunca entrega um pacote incompleto como se estivesse certo.
        if (e.code === 'ENOENT')
          throw falha('conflito', 'Um dos anexos não foi encontrado. Exporte sem os anexos.');
        throw e;
      });
      arquivoZipId = await registrarArquivo(
        ctx.tx,
        condominioId,
        { ...zip, nome: `${nome}.zip`, tipo: TIPO_ZIP },
        ctx.agora,
      );
    }
    const [e] = await ctx.tx
      .insert(exportacoes)
      .values({
        condominioId,
        competencia,
        colunas,
        status: 'pronta',
        arquivoCsvId,
        arquivoZipId,
        criadoPor: ctx.usuario.id,
        criadoEm: ctx.agora,
      })
      .returning();
    await registrar(ctx, 'exportacao.contador', 'exportacao', e!.id, null, {
      competencia,
      colunas,
      incluirAnexos,
      lancamentos: linhas.length,
    });
    return comoResposta(e!);
  },

  async exportacaoObter(ctx) {
    return comoResposta(await obter(ctx.tx, ctx.params.id));
  },

  async exportacaoBaixar(ctx) {
    const e = await obter(ctx.tx, ctx.params.id);
    const id = ctx.query.formato === 'csv' ? e.arquivoCsvId : e.arquivoZipId;
    const [a] = id ? await ctx.tx.select().from(arquivos).where(eq(arquivos.id, id)) : [];
    if (!a) throw falha('nao_encontrado');
    await registrar(ctx, 'exportacao.baixada', 'exportacao', e.id, null, {
      formato: ctx.query.formato,
    });
    return { caminho: a.caminho, nome: a.nomeOriginal, tipo: a.tipoMime };
  },
};
