/**
 * Início do morador (PRD §5.3): só o que é das unidades da própria pessoa, mesmo que ela também
 * seja da gestão (que, nas outras rotas, vê tudo).
 */
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { schema } from '@kondify/db';
import { OPERACAO, diaEmSaoPaulo } from '@kondify/shared';
import type { Handlers } from '../http/registrar.js';
import { EM_SESSAO } from '../servicos/assembleias.js';
import { comunicadosVisiveis } from '../servicos/comunidadeLeitura.js';
import { lerConfiguracoes } from '../servicos/financeiroBase.js';
import { STATUS_ABERTOS } from '../servicos/financeiroCobrancas.js';
import { comoRespostas } from './comunidade/comunicados.js';
import { comoMinha, minha, minhas } from './financeiro/morador.js';

const { assembleias, cobrancas, comunicados, encomendas } = schema;

const MAX_AVISOS = 3;

export const handlersInicioMorador: Handlers = {
  async mInicio(ctx) {
    const { tx, agora } = ctx;
    const { unidadeIds, papeis } = ctx.condominio;

    // A atrasada mais antiga vem antes da que ainda vai vencer.
    const [proxima] = await tx
      .select({ id: cobrancas.id })
      .from(cobrancas)
      .where(and(minhas(ctx), inArray(cobrancas.status, STATUS_ABERTOS)))
      .orderBy(asc(cobrancas.vencimento), asc(cobrancas.id))
      .limit(1);
    const { cobranca: cfg } = await lerConfiguracoes(tx, ctx.condominio.id);

    // Sem os papéis que veem tudo: aqui só entra o que foi publicado para a pessoa.
    const leitor = { unidadeIds, papeis: papeis.filter((p) => !OPERACAO.includes(p)) };
    const avisos = await tx
      .select()
      .from(comunicados)
      .where(await comunicadosVisiveis(tx, leitor, agora))
      .orderBy(desc(comunicados.fixado), desc(comunicados.publicadoEm), desc(comunicados.id))
      .limit(MAX_AVISOS);

    const [assembleia] = await tx
      .select({ id: assembleias.id, titulo: assembleias.titulo })
      .from(assembleias)
      .where(inArray(assembleias.status, [...EM_SESSAO]))
      .orderBy(desc(assembleias.dataHora), desc(assembleias.id))
      .limit(1);

    return {
      proximaCobranca: proxima
        ? comoMinha(await minha(ctx, proxima.id), diaEmSaoPaulo(agora), cfg)
        : null,
      avisos: await comoRespostas(ctx, avisos),
      encomendasPendentes: await tx.$count(
        encomendas,
        and(inArray(encomendas.unidadeId, unidadeIds), eq(encomendas.status, 'aguardando')),
      ),
      assembleiaAberta: assembleia ?? null,
    };
  },
};
