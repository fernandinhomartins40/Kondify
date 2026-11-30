/**
 * Handlers do módulo condominio (Onda 2, A5). Cada chave é um nome de rota de ROTAS.
 * Prontos: blocos, unidades, veículos e pets (PRD §6.2). Os outros respondem 501.
 */
import { and, asc, count, eq, gte, inArray, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { schema, type Transacao } from '@kondify/db';
import {
  LEITURA_FINANCEIRA,
  OPERACAO,
  PORTARIA,
  diaEmSaoPaulo,
  fracaoEmMilionesimos,
  fracoesSomamUm,
  type PapelCondominio,
} from '@kondify/shared';
import type { ContextoCondominio, UsuarioSessao } from '../contexto.js';
import { apagar } from '../http/banco.js';
import { comErroDoBanco, falha } from '../http/erros.js';
import type { Handlers, SaidaHandler } from '../http/registrar.js';
import { auditar, type Origem } from '../servicos/auditoria.js';
import { exigirUnidade, rotuloUnidade } from '../servicos/unidades.js';

const { blocos, unidades, membros, usuarios, garantidoras, veiculos, pets } = schema;

type Unidade = SaidaHandler<'unidadeObter'>;

interface Quem {
  tx: Transacao;
  condominio: ContextoCondominio;
  usuario: UsuarioSessao;
  origem: Origem;
  agora: Date;
}

function registrar(
  ctx: Quem,
  acao: string,
  entidade: string,
  entidadeId: string,
  antes: Record<string, unknown> | null,
  depois: Record<string, unknown> | null,
) {
  return auditar(
    ctx.tx,
    {
      condominioId: ctx.condominio.id,
      usuarioId: ctx.usuario.id,
      acao,
      entidade,
      entidadeId,
      antes,
      depois,
      origem: ctx.origem,
    },
    ctx.agora,
  );
}

const tem = (ctx: { condominio: ContextoCondominio }, grupo: readonly PapelCondominio[]) =>
  ctx.condominio.papeis.some((p) => grupo.includes(p));

/* ----------------------------------------------------------------- blocos */

const BLOCO_REPETIDO = { '23505': 'Já existe um bloco com esse nome.' };

function consultarBlocos(tx: Transacao, filtro?: SQL) {
  return tx
    .select({
      id: blocos.id,
      nome: blocos.nome,
      ordem: blocos.ordem,
      totalUnidades: count(unidades.id),
    })
    .from(blocos)
    .leftJoin(unidades, eq(unidades.blocoId, blocos.id))
    .where(filtro)
    .groupBy(blocos.id)
    .orderBy(asc(blocos.ordem), asc(blocos.nome));
}

async function obterBloco(tx: Transacao, id: string) {
  const [b] = await consultarBlocos(tx, eq(blocos.id, id));
  if (!b) throw falha('nao_encontrado');
  return b;
}

/* --------------------------------------------------------------- unidades */

const UNIDADE_REPETIDA = { '23505': 'Já existe uma unidade com esse número neste bloco.' };

/** Posição da última unidade da página: [ordem do bloco, id do bloco, número]. */
const Cursor = z.tuple([z.number().int(), z.string(), z.string()]);

function lerCursor(texto: string): z.infer<typeof Cursor> {
  try {
    return Cursor.parse(JSON.parse(Buffer.from(texto, 'base64url').toString('utf8')));
  } catch {
    throw falha('validacao', 'Página inválida. Recarregue a lista.');
  }
}

const ORDEM_BLOCO = sql<number>`coalesce(${blocos.ordem}, -1)`;
const ID_BLOCO = sql<string>`coalesce(${unidades.blocoId}::text, '')`;
/** "9" vem antes de "101" (o número tem no máximo 20 caracteres). */
const NUMERO_ALINHADO = sql<string>`lpad(${unidades.numero}, 20, '0')`;

type CtxLeitura = Pick<Quem, 'tx' | 'condominio' | 'agora'>;

async function buscarUnidades(
  ctx: CtxLeitura,
  filtro: SQL | undefined,
  limite: number,
): Promise<{ unidade: Unidade; cursor: string }[]> {
  const linhas = await ctx.tx
    .select({ u: unidades, blocoNome: blocos.nome, ordem: ORDEM_BLOCO })
    .from(unidades)
    .leftJoin(blocos, eq(blocos.id, unidades.blocoId))
    .where(filtro)
    .orderBy(ORDEM_BLOCO, ID_BLOCO, NUMERO_ALINHADO, asc(unidades.numero))
    .limit(limite);
  if (!linhas.length) return [];

  const ids = linhas.map((l) => l.u.id);
  const moradores = await ctx.tx
    .select({
      unidadeId: membros.unidadeId,
      usuarioId: membros.usuarioId,
      nome: usuarios.nome,
      subtipo: membros.subtipo,
    })
    .from(membros)
    .innerJoin(usuarios, eq(usuarios.id, membros.usuarioId))
    .where(
      and(inArray(membros.unidadeId, ids), eq(membros.papel, 'morador'), eq(membros.ativo, true)),
    )
    .orderBy(asc(usuarios.nome));

  // PRD §3: o porteiro lista as unidades, mas não vê dado financeiro.
  const financeiro = tem(ctx, LEITURA_FINANCEIRA);
  const hoje = diaEmSaoPaulo(ctx.agora);
  const cedidas = financeiro
    ? await ctx.tx
        .select({ unidadeId: garantidoras.unidadeId })
        .from(garantidoras)
        .where(
          and(
            inArray(garantidoras.unidadeId, ids),
            lte(garantidoras.inicio, hoje),
            or(isNull(garantidoras.fim), gte(garantidoras.fim, hoje)),
          ),
        )
    : [];

  return linhas.map(({ u, blocoNome, ordem }) => ({
    cursor: Buffer.from(JSON.stringify([Number(ordem), u.blocoId ?? '', u.numero])).toString(
      'base64url',
    ),
    unidade: {
      id: u.id,
      blocoId: u.blocoId,
      blocoNome,
      numero: u.numero,
      rotulo: rotuloUnidade(blocoNome, u.numero),
      tipo: u.tipo as Unidade['tipo'],
      fracaoIdeal: u.fracaoIdeal,
      areaM2: u.areaM2,
      responsavelFinanceiroId: financeiro ? u.responsavelFinanceiroId : null,
      cedidaGarantidora: cedidas.some((c) => c.unidadeId === u.id),
      moradores: moradores
        .filter((m) => m.unidadeId === u.id)
        .map((m) => ({
          usuarioId: m.usuarioId,
          nome: m.nome,
          subtipo: m.subtipo as 'proprietario' | 'inquilino' | null,
        })),
    },
  }));
}

async function obterUnidade(ctx: CtxLeitura, id: string): Promise<Unidade> {
  const [r] = await buscarUnidades(ctx, eq(unidades.id, id), 1);
  if (!r) throw falha('nao_encontrado');
  return r.unidade;
}

/** Para a auditoria: sem os nomes dos moradores, que não fazem parte da mudança. */
function semMoradores({ moradores: _, ...dados }: Unidade) {
  return dados;
}

/** Bloco e responsável precisam ser deste condomínio (a FK não passa pelo RLS). */
async function conferirReferencias(
  tx: Transacao,
  e: { blocoId?: string | null; responsavelFinanceiroId?: string | null },
) {
  if (e.blocoId) {
    const [b] = await tx.select({ id: blocos.id }).from(blocos).where(eq(blocos.id, e.blocoId));
    if (!b) throw falha('validacao', 'Bloco não encontrado.', { blocoId: 'Bloco inválido.' });
  }
  if (e.responsavelFinanceiroId) {
    const [m] = await tx
      .select({ id: membros.id })
      .from(membros)
      .where(and(eq(membros.usuarioId, e.responsavelFinanceiroId), eq(membros.ativo, true)))
      .limit(1);
    if (!m) {
      const erro = 'O responsável financeiro precisa ser membro ativo do condomínio.';
      throw falha('validacao', erro, { responsavelFinanceiroId: erro });
    }
  }
}

/* --------------------------------------------------------- veículos e pets */

/** Unidades que o usuário pode ver (undefined = todas): portaria e gestão, todas; morador, as dele. */
function unidadesVisiveis(
  ctx: { condominio: ContextoCondominio },
  pedida?: string,
): string[] | undefined {
  if (tem(ctx, PORTARIA)) return pedida ? [pedida] : undefined;
  return ctx.condominio.unidadeIds.filter((id) => !pedida || id === pedida);
}

const podeEscrever = (ctx: { condominio: ContextoCondominio }, unidadeId: string) =>
  tem(ctx, OPERACAO) || ctx.condominio.unidadeIds.includes(unidadeId);

async function exigirEscrita(ctx: Pick<Quem, 'tx' | 'condominio'>, unidadeId: string) {
  if (!podeEscrever(ctx, unidadeId)) throw falha('proibido');
  await exigirUnidade(ctx.tx, unidadeId);
}

export const handlersCondominio: Handlers = {
  async blocosListar(ctx) {
    return { itens: await consultarBlocos(ctx.tx) };
  },

  async blocoCriar(ctx) {
    const [b] = await comErroDoBanco(
      ctx.tx
        .insert(blocos)
        .values({ ...ctx.corpo, condominioId: ctx.condominio.id })
        .returning(),
      BLOCO_REPETIDO,
    );
    await registrar(ctx, 'bloco.criado', 'bloco', b!.id, null, ctx.corpo);
    return { ...b!, totalUnidades: 0 };
  },

  async blocoAtualizar(ctx) {
    const antes = await obterBloco(ctx.tx, ctx.params.id);
    if (!Object.keys(ctx.corpo).length) return antes;
    await comErroDoBanco(
      ctx.tx.update(blocos).set(ctx.corpo).where(eq(blocos.id, antes.id)),
      BLOCO_REPETIDO,
    );
    const depois = await obterBloco(ctx.tx, antes.id);
    await registrar(ctx, 'bloco.atualizado', 'bloco', antes.id, antes, depois);
    return depois;
  },

  async blocoRemover(ctx) {
    const antes = await obterBloco(ctx.tx, ctx.params.id);
    await comErroDoBanco(apagar(ctx.tx, blocos).where(eq(blocos.id, antes.id)), {
      '23503': 'Este bloco tem unidades. Mova ou remova as unidades antes.',
    });
    await registrar(ctx, 'bloco.removido', 'bloco', antes.id, antes, null);
  },

  async unidadesListar(ctx) {
    const { blocoId, busca, cursor, limite } = ctx.query;
    const filtros: SQL[] = [];
    if (blocoId) filtros.push(eq(unidades.blocoId, blocoId));
    const termo = busca?.trim().toLowerCase();
    if (termo)
      filtros.push(
        sql`strpos(lower(concat_ws(' · ', ${blocos.nome}, ${unidades.numero})), ${termo}) > 0`,
      );
    if (cursor) {
      const [ordem, bloco, numero] = lerCursor(cursor);
      filtros.push(
        sql`(${ORDEM_BLOCO}, ${ID_BLOCO}, ${NUMERO_ALINHADO}, ${unidades.numero})
          > (${ordem}::int, ${bloco}::text, lpad(${numero}::text, 20, '0'), ${numero}::text)`,
      );
    }
    const linhas = await buscarUnidades(ctx, and(...filtros), limite + 1);
    const pagina = linhas.slice(0, limite);
    return {
      itens: pagina.map((l) => l.unidade),
      proximoCursor: linhas.length > limite ? pagina.at(-1)!.cursor : null,
    };
  },

  async unidadesFracoes(ctx) {
    const linhas = await ctx.tx.select({ fracao: unidades.fracaoIdeal }).from(unidades);
    const fracoes = linhas.map((l) => l.fracao);
    const soma = fracoes.reduce((s, f) => s + fracaoEmMilionesimos(f), 0n);
    const decimais = String(soma % 1_000_000n).padStart(6, '0');
    return { soma: `${soma / 1_000_000n}.${decimais}`, valida: fracoesSomamUm(fracoes) };
  },

  async unidadeObter(ctx) {
    return obterUnidade(ctx, ctx.params.id);
  },

  async unidadeCriar(ctx) {
    await conferirReferencias(ctx.tx, ctx.corpo);
    const [u] = await comErroDoBanco(
      ctx.tx
        .insert(unidades)
        .values({ ...ctx.corpo, condominioId: ctx.condominio.id })
        .returning({ id: unidades.id }),
      UNIDADE_REPETIDA,
    );
    await registrar(ctx, 'unidade.criada', 'unidade', u!.id, null, ctx.corpo);
    return obterUnidade(ctx, u!.id);
  },

  async unidadeAtualizar(ctx) {
    const antes = await obterUnidade(ctx, ctx.params.id);
    if (!Object.keys(ctx.corpo).length) return antes;
    await conferirReferencias(ctx.tx, ctx.corpo);
    await comErroDoBanco(
      ctx.tx
        .update(unidades)
        .set({ ...ctx.corpo, atualizadoEm: ctx.agora })
        .where(eq(unidades.id, antes.id)),
      UNIDADE_REPETIDA,
    );
    const depois = await obterUnidade(ctx, antes.id);
    await registrar(
      ctx,
      'unidade.atualizada',
      'unidade',
      antes.id,
      semMoradores(antes),
      semMoradores(depois),
    );
    return depois;
  },

  async unidadeRemover(ctx) {
    const antes = await obterUnidade(ctx, ctx.params.id);
    await comErroDoBanco(apagar(ctx.tx, unidades).where(eq(unidades.id, antes.id)), {
      '23503': 'Esta unidade tem moradores, cobranças ou outros registros e não pode ser removida.',
    });
    await registrar(ctx, 'unidade.removida', 'unidade', antes.id, semMoradores(antes), null);
  },

  async veiculosListar(ctx) {
    const ids = unidadesVisiveis(ctx, ctx.query.unidadeId);
    const itens = await ctx.tx
      .select()
      .from(veiculos)
      .where(ids && inArray(veiculos.unidadeId, ids))
      .orderBy(asc(veiculos.placa));
    return { itens };
  },

  async veiculoCriar(ctx) {
    await exigirEscrita(ctx, ctx.corpo.unidadeId);
    // Sem hífen: "ABC-1234" e "ABC1234" são o mesmo veículo.
    const dados = { ...ctx.corpo, placa: ctx.corpo.placa.replace('-', '') };
    const [v] = await comErroDoBanco(
      ctx.tx
        .insert(veiculos)
        .values({ ...dados, condominioId: ctx.condominio.id })
        .returning(),
      { '23505': 'Esta placa já está cadastrada no condomínio.' },
    );
    await registrar(ctx, 'veiculo.criado', 'veiculo', v!.id, null, dados);
    return v!;
  },

  async veiculoRemover(ctx) {
    const [v] = await ctx.tx.select().from(veiculos).where(eq(veiculos.id, ctx.params.id));
    // 404 também para a unidade de outro morador: não revela que o registro existe.
    if (!v || !podeEscrever(ctx, v.unidadeId)) throw falha('nao_encontrado');
    await apagar(ctx.tx, veiculos).where(eq(veiculos.id, v.id));
    await registrar(ctx, 'veiculo.removido', 'veiculo', v.id, v, null);
  },

  async petsListar(ctx) {
    const ids = unidadesVisiveis(ctx, ctx.query.unidadeId);
    const itens = await ctx.tx
      .select()
      .from(pets)
      .where(ids && inArray(pets.unidadeId, ids))
      .orderBy(asc(pets.nome));
    return { itens };
  },

  async petCriar(ctx) {
    await exigirEscrita(ctx, ctx.corpo.unidadeId);
    const [p] = await ctx.tx
      .insert(pets)
      .values({ ...ctx.corpo, condominioId: ctx.condominio.id })
      .returning();
    await registrar(ctx, 'pet.criado', 'pet', p!.id, null, ctx.corpo);
    return p!;
  },

  async petRemover(ctx) {
    const [p] = await ctx.tx.select().from(pets).where(eq(pets.id, ctx.params.id));
    if (!p || !podeEscrever(ctx, p.unidadeId)) throw falha('nao_encontrado');
    await apagar(ctx.tx, pets).where(eq(pets.id, p.id));
    await registrar(ctx, 'pet.removido', 'pet', p.id, p, null);
  },
};
