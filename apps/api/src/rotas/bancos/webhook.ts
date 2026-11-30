/**
 * Webhook dos bancos (PRD §8.4, D24). `:contaId` é o id da conexão. Nada é gravado antes de validar
 * o corpo bruto com a credencial desta conexão; conexão inexistente, de outro provedor e
 * assinatura errada recebem a mesma resposta. O processamento fica para a fila.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { ErroBancario } from '@kondify/bancos';
import { comCondominio, schema } from '@kondify/db';
import { criarBanco, lerCredenciais } from '@kondify/financeiro/bancosConexao';
import { gravarEventos } from '@kondify/financeiro/bancosEventos';
import { enfileirarBanco } from '@kondify/financeiro/financeiroBanco';
import { falha } from '../../http/erros.js';
import type { Handlers } from '../../http/registrar.js';

const { conexoesBancarias } = schema;
const MAXIMO_DE_EVENTOS = 500;

export const handlersWebhook: Handlers = {
  async webhookBanco(ctx) {
    const { provedor, contaId } = ctx.params;
    const { config, db } = ctx.deps;
    const [conexao] = await ctx.plataforma((tx) =>
      tx
        .select()
        .from(conexoesBancarias)
        .where(
          and(
            eq(conexoesBancarias.id, contaId),
            eq(conexoesBancarias.provedor, provedor),
            // Com erro ou aguardando teste, os boletos já emitidos continuam sendo pagos.
            inArray(conexoesBancarias.status, ['ativa', 'erro', 'pendente']),
          ),
        ),
    );
    if (!conexao) throw falha('webhook_invalido');

    const corpo = ctx.req.corpoBruto ?? '';
    const consulta = Object.fromEntries(
      Object.entries((ctx.req.query ?? {}) as Record<string, unknown>).filter(
        (par): par is [string, string] => typeof par[1] === 'string',
      ),
    );
    let eventos;
    try {
      const banco = criarBanco(provedor, config.ambiente);
      const credenciais = lerCredenciais(config, conexao);
      if (!banco.validarWebhook?.(ctx.req.headers, corpo, credenciais, consulta))
        throw falha('webhook_invalido');
      eventos = banco.interpretarWebhook?.(corpo, ctx.req.headers) ?? [];
    } catch (e) {
      if (!(e instanceof ErroBancario)) throw e;
      throw e.codigo === 'entrada_invalida'
        ? falha('validacao', 'O corpo do webhook é inválido.')
        : falha('webhook_invalido');
    }
    if (eventos.length > MAXIMO_DE_EVENTOS)
      throw falha('validacao', 'O webhook tem eventos demais.');
    if (eventos.length)
      await comCondominio(
        db,
        { condominioId: conexao.condominioId, usuarioId: null },
        async (tx) => {
          const novos = await gravarEventos(tx, conexao, eventos, ctx.agora);
          const ids = novos.map((e) => e.id);
          await enfileirarBanco(tx, conexao.condominioId, 'banco.evento', ids, ctx.agora);
        },
      );
    return { recebido: true as const };
  },
};
