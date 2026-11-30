/** Quem vê comunicados e ocorrências, e quem abre os anexos deles e as fotos de encomendas. */
import { and, eq, inArray, lte, or, sql, type SQL } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { GESTAO, OPERACAO, PORTARIA, type PapelCondominio } from '@kondify/shared';
import type { VerificadorArquivo } from '../contexto.js';

const { comunicados, encomendas, membros, ocorrencias, unidades } = schema;

interface Leitor {
  usuarioId: string;
  papeis: readonly PapelCondominio[];
  unidadeIds: string[];
}

const algum = (papeis: readonly PapelCondominio[], grupo: readonly PapelCondominio[]) =>
  papeis.some((p) => grupo.includes(p));

/** `publicado_em` no futuro = comunicado agendado: só quem opera o condomínio o vê antes da hora. */
export const jaPublicado = (agora: Date) => lte(comunicados.publicadoEm, agora);

/** Comunicados que a pessoa vê: os publicados para ela; quem opera o condomínio vê todos. */
export async function comunicadosVisiveis(
  tx: Transacao,
  quem: Omit<Leitor, 'usuarioId'>,
  agora: Date,
): Promise<SQL | undefined> {
  if (algum(quem.papeis, OPERACAO)) return undefined;
  const blocos = quem.unidadeIds.length
    ? await tx
        .selectDistinct({ id: unidades.blocoId })
        .from(unidades)
        .where(inArray(unidades.id, quem.unidadeIds))
    : [];
  const alvoTem = (publico: string, campo: string, valores: readonly (string | null)[]) =>
    and(
      eq(comunicados.publico, publico),
      sql`exists (
        select 1 from jsonb_array_elements_text(${comunicados.alvo} -> ${campo}::text) as alvo(valor)
         where ${inArray(sql`alvo.valor`, [...valores])})`,
    );
  return and(
    jaPublicado(agora),
    or(
      eq(comunicados.publico, 'todos'),
      alvoTem('papeis', 'papeis', quem.papeis),
      alvoTem('unidades', 'unidadeIds', quem.unidadeIds),
      alvoTem(
        'bloco',
        'blocoIds',
        blocos.flatMap((b) => b.id ?? []),
      ),
    ),
  );
}

/** PRD §10.3: a ocorrência privada é só do autor e do síndico ou subsíndico. */
export function ocorrenciasVisiveis(quem: Omit<Leitor, 'unidadeIds'>): SQL | undefined {
  if (algum(quem.papeis, GESTAO)) return undefined;
  return or(eq(ocorrencias.privada, false), eq(ocorrencias.autorUsuarioId, quem.usuarioId));
}

/** Anexo de comunicado ou ocorrência que a pessoa vê, e foto de encomenda da unidade dela. */
export const criarVerificadorComunidade =
  (agora: () => Date): VerificadorArquivo =>
  async (tx, arquivo, quem) => {
    const contem = (coluna: typeof comunicados.anexos | typeof ocorrencias.fotos) =>
      sql`${coluna} @> ${JSON.stringify([arquivo.id])}::jsonb`;
    const minhas = await tx
      .select({ id: membros.unidadeId })
      .from(membros)
      .where(
        and(
          eq(membros.usuarioId, quem.usuarioId),
          eq(membros.papel, 'morador'),
          eq(membros.ativo, true),
        ),
      );
    const leitor = { ...quem, unidadeIds: minhas.flatMap((m) => m.id ?? []) };

    const [comunicado] = await tx
      .select({ id: comunicados.id })
      .from(comunicados)
      .where(and(contem(comunicados.anexos), await comunicadosVisiveis(tx, leitor, agora())))
      .limit(1);
    if (comunicado) return true;
    const [ocorrencia] = await tx
      .select({ id: ocorrencias.id })
      .from(ocorrencias)
      .where(and(contem(ocorrencias.fotos), ocorrenciasVisiveis(leitor)))
      .limit(1);
    if (ocorrencia) return true;
    const [encomenda] = await tx
      .select({ id: encomendas.id })
      .from(encomendas)
      .where(
        and(
          eq(encomendas.fotoArquivoId, arquivo.id),
          algum(quem.papeis, PORTARIA)
            ? undefined
            : inArray(encomendas.unidadeId, leitor.unidadeIds),
        ),
      )
      .limit(1);
    return !!encomenda;
  };
