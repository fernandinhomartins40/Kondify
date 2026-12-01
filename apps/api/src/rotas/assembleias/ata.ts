/** Ata: rascunho, PDF com hash e envio para assinatura (PRD §9.4). */
import { and, eq, inArray } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { GESTAO } from '@kondify/shared';
import { falha } from '../../http/erros.js';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import {
  exigirStatus,
  mudarStatus,
  travarAssembleia,
  type Assembleia,
} from '../../servicos/assembleias.js';
import { criarAta, rascunhoAta, textoParaPdf } from '../../servicos/assembleiasDocumentos.js';
import { signatariosPendentes } from '../../servicos/assinatura.js';
import { registrar, tem } from '../../servicos/condominio.js';
import { enfileirarNotificacao } from '../../servicos/notificar.js';
import { exigirVisivel } from './edital.js';

const { assembleias, documentos, membros } = schema;

/** Fases em que a ata já tem documento e todos podem ler. */
const COM_DOCUMENTO = ['ata_em_assinatura', 'concluida'];
const EM_REDACAO = ['encerrada', 'ata_em_redacao'];

async function responderAta(
  tx: Transacao,
  a: Assembleia,
): Promise<SaidaHandler<'assembleiaAtaObter'>> {
  const conteudo = a.ataConteudo ?? (await rascunhoAta(tx, a));
  if (!a.ataDocumentoId || !COM_DOCUMENTO.includes(a.status))
    return { conteudo, documentoId: null, hashSha256: null, signatariosPendentes: [] };
  const [d] = await tx.select().from(documentos).where(eq(documentos.id, a.ataDocumentoId));
  return {
    conteudo,
    documentoId: d!.id,
    hashSha256: d!.hashSha256,
    signatariosPendentes: await signatariosPendentes(tx, d!.id),
  };
}

export const handlersAta: Handlers = {
  async assembleiaAtaObter(ctx) {
    const a = await exigirVisivel(ctx, ctx.params.id);
    if (!COM_DOCUMENTO.includes(a.status)) {
      if (!tem(ctx, GESTAO)) throw falha('nao_encontrado');
      exigirStatus(a, EM_REDACAO, 'A ata fica disponível depois do encerramento da assembleia.');
    }
    return responderAta(ctx.tx, a);
  },

  async assembleiaAtaSalvar(ctx) {
    const { tx } = ctx;
    const a = await travarAssembleia(tx, ctx.params.id, 'exclusiva');
    exigirStatus(
      a,
      [...EM_REDACAO, 'ata_em_assinatura'],
      'A ata só pode ser editada entre o encerramento e a última assinatura.',
    );
    const ataConteudo = textoParaPdf(ctx.corpo.conteudo);
    await tx
      .update(assembleias)
      .set({ ataConteudo, atualizadoEm: ctx.agora })
      .where(eq(assembleias.id, a.id));
    // O documento em assinatura não muda: ele sai da lista dos moradores e deixa de poder ser
    // assinado. Ao finalizar de novo, nasce outra versão, que todos precisam assinar.
    if (a.status === 'ata_em_assinatura')
      await tx
        .update(documentos)
        .set({ visibilidade: 'gestao' })
        .where(eq(documentos.id, a.ataDocumentoId!));
    if (a.status !== 'ata_em_redacao') await mudarStatus(tx, a, 'ata_em_redacao', ctx.agora);
    await registrar(
      ctx,
      'assembleia.ata_salva',
      'assembleia',
      a.id,
      {
        status: a.status,
        documentoId: a.status === 'ata_em_assinatura' ? a.ataDocumentoId : null,
      },
      { status: 'ata_em_redacao' },
    );
    return responderAta(tx, { ...a, ataConteudo, status: 'ata_em_redacao' });
  },

  async assembleiaAtaFinalizar(ctx) {
    const { tx } = ctx;
    const signatarios = [...new Set(ctx.corpo.signatarioUsuarioIds)];
    const a = await travarAssembleia(tx, ctx.params.id, 'exclusiva');
    exigirStatus(a, ['ata_em_redacao'], 'Salve o rascunho da ata antes de enviar para assinatura.');
    const ativos = await tx
      .selectDistinct({ usuarioId: membros.usuarioId })
      .from(membros)
      .where(and(inArray(membros.usuarioId, signatarios), eq(membros.ativo, true)));
    if (ativos.length !== signatarios.length) {
      const erro = 'Todos os signatários precisam ser membros ativos do condomínio.';
      throw falha('validacao', erro, { signatarioUsuarioIds: erro });
    }
    const doc = await criarAta(tx, {
      arquivosDir: ctx.deps.config.arquivosDir,
      assembleia: a,
      conteudo: a.ataConteudo!,
      signatarios,
      criadoPor: ctx.usuario.id,
      agora: ctx.agora,
    });
    await tx.update(assembleias).set({ ataDocumentoId: doc.id }).where(eq(assembleias.id, a.id));
    await mudarStatus(tx, a, 'ata_em_assinatura', ctx.agora);
    await enfileirarNotificacao(
      tx,
      signatarios.map((usuarioId) => ({
        condominioId: a.condominioId,
        chave: `ata:${doc.id}:assinar:${usuarioId}`,
        usuarioId,
        categoria: 'assembleia',
        titulo: 'Ata para assinar',
        corpo: 'Há uma ata de assembleia esperando a sua assinatura no Kondify.',
        corpoEmail: `A ata da assembleia "${a.titulo}" está pronta. Leia o documento e assine pelo Kondify com o código enviado ao seu e-mail.`,
        caminho: '/m/assembleias' as const,
      })),
      ctx.agora,
    );
    await registrar(
      ctx,
      'assembleia.ata_finalizada',
      'assembleia',
      a.id,
      { status: a.status },
      {
        status: 'ata_em_assinatura',
        documentoId: doc.id,
        // "hash" seria ocultado pela auditoria, e este valor é público.
        sha256: doc.hashSha256,
        versao: doc.versao,
        signatarios,
      },
    );
    return responderAta(tx, { ...a, ataDocumentoId: doc.id, status: 'ata_em_assinatura' });
  },
};
