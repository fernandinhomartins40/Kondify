/** Documentos (PRD §10.6). As rotas de assinatura são do módulo de assembleia e assinatura. */
import { and, desc, eq, type SQL } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { OPERACAO } from '@kondify/shared';
import { apagar } from '../../http/banco.js';
import { comErroDoBanco, falha } from '../../http/erros.js';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import { comoRef } from '../../servicos/comunidadeArquivos.js';
import { documentosVisiveis, publicarDocumento } from '../../servicos/comunidadeDocumentos.js';
import { depoisDe, paginar, registrar, tem } from '../financeiro/comum.js';

const { arquivos, documentos } = schema;

type Documento = SaidaHandler<'documentoObter'>;

/** PRD §3: o contador anexa documentos fiscais; convenção, atas e contratos são da gestão. */
const PASTAS_CONTADOR = ['prestacoes_contas', 'outros'];

function buscar(tx: Transacao, filtro: SQL | undefined, limite: number) {
  return tx
    .select({ d: documentos, a: arquivos })
    .from(documentos)
    .innerJoin(arquivos, eq(arquivos.id, documentos.arquivoId))
    .where(filtro)
    .orderBy(desc(documentos.id))
    .limit(limite);
}

type Linha = Awaited<ReturnType<typeof buscar>>[number];

/** 404 também para o documento restrito: não revela que ele existe. */
async function obter(ctx: Parameters<typeof documentosVisiveis>[0], id: string): Promise<Linha> {
  const [linha] = await buscar(ctx.tx, and(eq(documentos.id, id), documentosVisiveis(ctx)), 1);
  if (!linha) throw falha('nao_encontrado');
  return linha;
}

const comoResposta = ({ d, a }: Linha): Documento => ({
  id: d.id,
  titulo: d.titulo,
  pasta: d.pasta as Documento['pasta'],
  visibilidade: d.visibilidade as Documento['visibilidade'],
  versao: d.versao,
  hashSha256: d.hashSha256,
  arquivo: comoRef(a),
  assinado: d.assinado,
  criadoEm: d.criadoEm.toISOString(),
});

export const handlersDocumentos: Handlers = {
  async documentosListar(ctx) {
    const { pasta, cursor, limite } = ctx.query;
    if (cursor) await obter(ctx, cursor);
    const linhas = await buscar(
      ctx.tx,
      and(
        documentosVisiveis(ctx),
        pasta && eq(documentos.pasta, pasta),
        await depoisDe(ctx.tx, documentos, documentos.id, cursor),
      ),
      limite + 1,
    );
    return paginar(linhas.map(comoResposta), limite);
  },

  async documentoObter(ctx) {
    return comoResposta(await obter(ctx, ctx.params.id));
  },

  async documentoCriar(ctx) {
    const { titulo, pasta, visibilidade, versaoDe } = ctx.corpo;
    if (!tem(ctx, OPERACAO) && !PASTAS_CONTADOR.includes(pasta))
      throw falha('proibido', 'O contador só publica em "Prestações de contas" e "Outros".');
    const id = await publicarDocumento(ctx, ctx.corpo);
    // Sem o id do arquivo: quem lê a auditoria pode não ter acesso ao documento.
    await registrar(ctx, 'documento.criado', 'documento', id, null, {
      titulo: visibilidade === 'gestao' ? undefined : titulo,
      pasta,
      visibilidade,
      versaoDe,
    });
    return comoResposta(await obter(ctx, id));
  },

  async documentoBaixar(ctx) {
    const { a } = await obter(ctx, ctx.params.id);
    return { caminho: a.caminho, nome: a.nomeOriginal, tipo: a.tipoMime };
  },

  async documentoRemover(ctx) {
    const [d] = await ctx.tx
      .select()
      .from(documentos)
      .where(eq(documentos.id, ctx.params.id))
      .for('update');
    if (!d) throw falha('nao_encontrado');
    if (d.assinado)
      throw falha('estado_invalido', 'Documento assinado não pode ser alterado nem removido.');
    await comErroDoBanco(apagar(ctx.tx, documentos).where(eq(documentos.id, d.id)), {
      '23503':
        'Este documento está em uso (nova versão, assinatura, contrato, ata, prestação de contas ou configurações) e não pode ser removido.',
    });
    await registrar(
      ctx,
      'documento.removido',
      'documento',
      d.id,
      { pasta: d.pasta, visibilidade: d.visibilidade, versao: d.versao },
      null,
    );
  },
};
