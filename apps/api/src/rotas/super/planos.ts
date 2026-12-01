/**
 * Planos e preços (A14). A configuração vale só para frente, com histórico; a do banco substitui
 * as variáveis de ambiente assim que existir. Mudar preço NUNCA muda sozinho uma assinatura que
 * já está no Asaas: a troca do valor lá não está confirmada na documentação (PUT
 * /v3/subscriptions/{id} não tem `value`), então a diferença vira pendência no painel.
 */
import { and, desc, eq, isNotNull, isNull } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { emailsSindico } from '@kondify/shared/emails';
import type { Config } from '../../config.js';
import { falha } from '../../http/erros.js';
import type { Handlers } from '../../http/registrar.js';
import { avisarSindicos, lerPlanoVigente, valorCalculado } from '../../servicos/plataforma.js';
import { respostaPreco } from './clientes.js';
import { auditarSuper } from './comum.js';

const {
  assinaturasSaas,
  condominios,
  configuracoesPlataforma,
  precosClientes,
  unidades,
  usuarios,
} = schema;

const unidadesDe = async (tx: Transacao, condominioId: string) =>
  (await tx.$count(unidades, eq(unidades.condominioId, condominioId))) as number;

/** Assinaturas no Asaas cujo valor difere do calculado hoje (pendência de revisão). */
export async function valoresDesatualizados(tx: Transacao, config: Config, agora: Date) {
  const vinculadas = await tx
    .select({
      condominioId: assinaturasSaas.condominioId,
      nome: condominios.nomeFantasia,
      valor: assinaturasSaas.valorCentavos,
      desde: assinaturasSaas.atualizadoEm,
    })
    .from(assinaturasSaas)
    .innerJoin(condominios, eq(condominios.id, assinaturasSaas.condominioId))
    .where(isNotNull(assinaturasSaas.asaasAssinaturaId));
  const saida = [];
  for (const v of vinculadas) {
    const calc = await valorCalculado(
      tx,
      config,
      v.condominioId,
      await unidadesDe(tx, v.condominioId),
      agora,
    );
    if (calc !== null && calc !== v.valor) saida.push({ ...v, calculado: calc });
  }
  return saida;
}

export const handlersSuperPlanos: Handlers = {
  async superPlanos(ctx) {
    const vigente = await lerPlanoVigente(ctx.tx, ctx.deps.config, ctx.agora);
    const historico = await ctx.tx
      .select({ c: configuracoesPlataforma, nome: usuarios.nome })
      .from(configuracoesPlataforma)
      .leftJoin(usuarios, eq(usuarios.id, configuracoesPlataforma.criadoPor))
      .orderBy(desc(configuracoesPlataforma.vigenteDesde), desc(configuracoesPlataforma.id))
      .limit(50);
    return {
      origem: vigente.origem,
      vigente:
        vigente.precoBaseCentavos === null || vigente.precoPorUnidadeCentavos === null
          ? null
          : {
              precoBaseCentavos: vigente.precoBaseCentavos,
              precoPorUnidadeCentavos: vigente.precoPorUnidadeCentavos,
              diasTeste: vigente.diasTeste,
              diasTolerancia: vigente.diasTolerancia,
            },
      historico: historico.map(({ c, nome }) => ({
        id: c.id,
        precoBaseCentavos: c.precoBaseCentavos,
        precoPorUnidadeCentavos: c.precoPorUnidadeCentavos,
        diasTeste: c.diasTeste,
        diasTolerancia: c.diasTolerancia,
        vigenteDesde: c.vigenteDesde.toISOString(),
        motivo: c.motivo,
        criadoPorNome: nome,
        criadoEm: c.criadoEm.toISOString(),
      })),
      divergentes: (await valoresDesatualizados(ctx.tx, ctx.deps.config, ctx.agora)).length,
    };
  },

  async superPlanoCriar(ctx) {
    const { vigenteDesde, motivo, ...p } = ctx.corpo;
    const desde = vigenteDesde ? new Date(vigenteDesde) : ctx.agora;
    // Só para frente: o passado já foi cobrado com o preço da época.
    if (desde.getTime() < ctx.agora.getTime() - 60_000)
      throw falha('validacao', 'A vigência não pode começar no passado.', {
        vigenteDesde: 'Use agora ou uma data futura.',
      });
    const [c] = await ctx.tx
      .insert(configuracoesPlataforma)
      .values({ ...p, vigenteDesde: desde, motivo, criadoPor: ctx.usuario.id, criadoEm: ctx.agora })
      .returning();
    await auditarSuper(ctx, 'plano_criado', 'configuracao_plataforma', c!.id, {
      depois: { ...p, vigenteDesde: desde.toISOString(), motivo },
    });
    const [u] = await ctx.tx
      .select({ nome: usuarios.nome })
      .from(usuarios)
      .where(eq(usuarios.id, ctx.usuario.id));
    return {
      id: c!.id,
      ...p,
      vigenteDesde: c!.vigenteDesde.toISOString(),
      motivo,
      criadoPorNome: u?.nome ?? null,
      criadoEm: c!.criadoEm.toISOString(),
    };
  },

  async superPrecoCliente(ctx) {
    const { id } = ctx.params;
    const [c] = await ctx.tx
      .select({ nome: condominios.nomeFantasia })
      .from(condominios)
      .where(eq(condominios.id, id))
      .for('no key update');
    if (!c) throw falha('nao_encontrado');
    const n = await unidadesDe(ctx.tx, id);
    const antes = await valorCalculado(ctx.tx, ctx.deps.config, id, n, ctx.agora);
    const { motivo, ...p } = ctx.corpo;
    const [novo] = await ctx.tx
      .insert(precosClientes)
      .values({
        condominioId: id,
        valorMensalCentavos: p.valorMensalCentavos ?? null,
        descontoPercentual: p.descontoPercentual ?? null,
        validoAte: p.validoAte,
        motivo,
        criadoPor: ctx.usuario.id,
        criadoEm: ctx.agora,
      })
      .returning();
    await auditarSuper(ctx, 'preco_cliente', 'condominio', id, {
      condominioId: id,
      depois: { ...p, motivo },
    });
    const depois = await valorCalculado(ctx.tx, ctx.deps.config, id, n, ctx.agora);
    const [a] = await ctx.tx
      .select({ vinculada: assinaturasSaas.asaasAssinaturaId })
      .from(assinaturasSaas)
      .where(eq(assinaturasSaas.condominioId, id));
    // Vinculada, o valor no Asaas não muda sozinho: o aviso sai só quando valer de fato.
    if (!a?.vinculada && depois !== null && depois !== antes)
      await avisarSindicos(
        ctx.tx,
        ctx.deps.config,
        {
          condominioId: id,
          condominio: c.nome,
          tipo: 'valor_alterado',
          chave: `valor:${novo!.id}`,
          montar: (b) =>
            emailsSindico.valorAlterado({
              ...b,
              antesCentavos: antes,
              depoisCentavos: depois,
              desde: null,
            }),
        },
        ctx.agora,
      );
    return respostaPreco(novo!);
  },

  async superPrecoClienteRevogar(ctx) {
    const { id, precoId } = ctx.params;
    const [p] = await ctx.tx
      .update(precosClientes)
      .set({ revogadoEm: ctx.agora, revogadoPor: ctx.usuario.id })
      .where(
        and(
          eq(precosClientes.id, precoId),
          eq(precosClientes.condominioId, id),
          isNull(precosClientes.revogadoEm),
        ),
      )
      .returning();
    if (!p) throw falha('nao_encontrado');
    await auditarSuper(ctx, 'preco_cliente_revogado', 'condominio', id, {
      condominioId: id,
      depois: { precoId, motivo: ctx.corpo.motivo },
    });
    return respostaPreco(p);
  },
};
