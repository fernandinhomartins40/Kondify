/**
 * Remessas e retornos CNAB. Quem gera a remessa é o worker, porque o CPF do pagador não pode ser
 * lido pelo papel da API (RLS): `remessaCriar` só põe o pedido na fila do worker (D53).
 */
import { readFile } from 'node:fs/promises';
import { and, desc, eq, inArray, ne } from 'drizzle-orm';
import { schema } from '@kondify/db';
import { enfileirarBanco } from '@kondify/financeiro/financeiroBanco';
import { falha } from '../../http/erros.js';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import { caminhoAbsoluto, sha256 } from '../../servicos/arquivos.js';
import {
  LIMITE_RETORNO_BYTES,
  processarRetorno,
  type Retorno,
} from '../../servicos/bancosRetorno.js';
import { DOCUMENTOS_POR_BANCO } from '../../servicos/condominioTransicao.js';
import { exigirArquivo } from '../../servicos/financeiroBase.js';
import { depoisDe, paginar, registrar } from '../financeiro/comum.js';

const { arquivos, conexoesBancarias, remessasCnab, retornosCnab } = schema;

const respostaRetorno = (r: Retorno) => ({ ...r, criadoEm: r.criadoEm.toISOString() });

export const handlersCnab: Handlers = {
  async bancosDocumentos() {
    return {
      itens: Object.entries(DOCUMENTOS_POR_BANCO).map(([banco, documentos]) => ({
        banco,
        documentos,
      })),
    };
  },

  async remessasListar(ctx) {
    const { cursor, limite } = ctx.query;
    const lista = await ctx.tx
      .select()
      .from(remessasCnab)
      .where(await depoisDe(ctx.tx, remessasCnab, remessasCnab.criadoEm, cursor))
      .orderBy(desc(remessasCnab.criadoEm), desc(remessasCnab.id))
      .limit(limite + 1);
    return paginar(
      lista.map((r) => ({
        ...r,
        status: r.status as SaidaHandler<'remessasListar'>['itens'][number]['status'],
        criadoEm: r.criadoEm.toISOString(),
      })),
      limite,
    );
  },

  async remessaCriar(ctx) {
    const { conexaoId } = ctx.corpo;
    // Filtro do condomínio explícito, além do RLS.
    const [conexao] = await ctx.tx
      .select({ id: conexoesBancarias.id })
      .from(conexoesBancarias)
      .where(
        and(
          eq(conexoesBancarias.id, conexaoId),
          eq(conexoesBancarias.condominioId, ctx.condominio.id),
          inArray(conexoesBancarias.provedor, ['cnab240', 'cnab400']),
          ne(conexoesBancarias.status, 'desativada'),
        ),
      );
    if (!conexao)
      throw falha('validacao', 'Escolha uma conexão CNAB ativa.', {
        conexaoId: 'Conexão inválida.',
      });
    // Um job por conexão: pedir de novo com um pendente não cria outro.
    await enfileirarBanco(ctx.tx, ctx.condominio.id, 'banco.remessa', [conexao.id], ctx.agora);
    await registrar(ctx, 'banco.remessa_pedida', 'conexao_bancaria', conexao.id, null, null);
    return { conexaoId: conexao.id, agendada: true as const };
  },

  async remessaBaixar(ctx) {
    const [r] = await ctx.tx
      .select({ arquivo: arquivos, nome: remessasCnab.nomeArquivo })
      .from(remessasCnab)
      .innerJoin(
        arquivos,
        and(
          eq(arquivos.id, remessasCnab.arquivoId),
          eq(arquivos.condominioId, remessasCnab.condominioId),
        ),
      )
      .where(eq(remessasCnab.id, ctx.params.id));
    if (!r) throw falha('nao_encontrado');
    // O arquivo tem nome e CPF dos pagadores: fica registrado quem baixou.
    await registrar(ctx, 'banco.remessa_baixada', 'remessa_cnab', ctx.params.id, null, {
      nomeArquivo: r.nome,
    });
    return { caminho: r.arquivo.caminho, nome: r.nome, tipo: r.arquivo.tipoMime };
  },

  async retornosListar(ctx) {
    const { cursor, limite } = ctx.query;
    const lista = await ctx.tx
      .select()
      .from(retornosCnab)
      .where(await depoisDe(ctx.tx, retornosCnab, retornosCnab.criadoEm, cursor))
      .orderBy(desc(retornosCnab.criadoEm), desc(retornosCnab.id))
      .limit(limite + 1);
    return paginar(lista.map(respostaRetorno), limite);
  },

  async retornoEnviar(ctx) {
    const { conexaoId, arquivoId } = ctx.corpo;
    const { config } = ctx.deps;
    const arquivo = (await exigirArquivo(ctx.tx, arquivoId, 'arquivoId'))!;
    if (arquivo.tamanho > LIMITE_RETORNO_BYTES) throw falha('arquivo_grande');
    const conteudo = await readFile(caminhoAbsoluto(config.arquivosDir, arquivo.caminho)).catch(
      () => null,
    );
    if (!conteudo || sha256(conteudo) !== arquivo.sha256)
      throw falha('nao_encontrado', 'O arquivo não está mais disponível. Envie de novo.');
    const r = await processarRetorno(
      ctx.tx,
      ctx.condominio.id,
      { conexaoId, arquivo, conteudo, usuarioId: ctx.usuario.id },
      ctx.agora,
      config.ambiente,
    );
    await registrar(ctx, 'banco.retorno_processado', 'retorno_cnab', r.id, null, {
      conexaoId,
      nomeArquivo: r.nomeArquivo,
      eventos: r.eventos,
      baixas: r.baixas,
      pendencias: r.pendencias,
    });
    return respostaRetorno(r);
  },
};
