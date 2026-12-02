/**
 * Arquivos soltos (D57): um upload que nenhum registro usa há mais de 24 h sai do banco e do
 * disco. As referências vêm do catálogo do Postgres, para nenhuma tabela nova ficar de fora:
 * toda FK para `arquivos` e TODA coluna jsonb (anexos, fotos, defesa, payloads, auditoria...).
 * Na dúvida (o id aparece em qualquer jsonb), o arquivo fica.
 */
import { unlink } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { and, asc, gt, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import { comPlataforma, dataSql, schema, type BancoDados, type Transacao } from '@kondify/db';

const { arquivos } = schema;

export const IDADE_MINIMA_MS = 24 * 60 * 60 * 1000;
const LOTE = 200;
const RE_CAMINHO = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(png|jpg|webp|pdf|xlsx|csv|ofx|zip)$/;

interface Lote {
  candidatos: { id: string; criadoEm: Date }[];
  apagados: { caminho: string; tamanho: number }[];
}

interface Coluna {
  tabela: string;
  coluna: string;
}

async function colunas(tx: Transacao) {
  const fks = await tx.execute(sql`
    select r.relname::text as tabela, a.attname::text as coluna
      from pg_constraint c
      join pg_class r on r.oid = c.conrelid
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
     where c.contype = 'f' and c.confrelid = 'public.arquivos'::regclass`);
  const jsonb = await tx.execute(sql`
    select c.relname::text as tabela, a.attname::text as coluna
      from pg_attribute a
      join pg_class c on c.oid = a.attrelid
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p') and a.attnum > 0
       and not a.attisdropped and a.atttypid = 'jsonb'::regtype`);
  return { fks: linhas<Coluna>(fks), jsonb: linhas<Coluna>(jsonb) };
}

/** postgres.js devolve um array; o PGlite, `{ rows }`. */
function linhas<T>(r: unknown): T[] {
  return (Array.isArray(r) ? r : (r as { rows: T[] }).rows) as T[];
}

const ident = (c: Coluna) => ({ t: sql.identifier(c.tabela), c: sql.identifier(c.coluna) });

/** Ids que aparecem em alguma coluna jsonb (texto com o id, em qualquer profundidade). */
async function citadosEmJsonb(tx: Transacao, jsonb: Coluna[], ids: string[]): Promise<Set<string>> {
  const citados = new Set<string>();
  const padroes = sql`array[${sql.join(
    ids.map((id) => sql`${`%${id}%`}`),
    sql`, `,
  )}]::text[]`;
  for (const col of jsonb) {
    const { t, c } = ident(col);
    const r = linhas<{ texto: string }>(
      await tx.execute(
        sql`select ${c}::text as texto from ${t} where ${c}::text ilike any(${padroes})`,
      ),
    );
    for (const { texto } of r) {
      const minusculo = texto.toLowerCase();
      for (const id of ids) if (minusculo.includes(id)) citados.add(id);
    }
  }
  return citados;
}

/**
 * Apaga os soltos em lotes (cursor por data e id: os que ficam não travam a fila) e devolve
 * quantos saíram. Sem `arquivosDir`, só o banco não basta: não apaga nada.
 */
export async function apagarArquivosSoltos(
  db: BancoDados,
  arquivosDir: string,
  agora: Date,
): Promise<{ apagados: number; bytes: number }> {
  const raiz = resolve(arquivosDir);
  const limite = new Date(agora.getTime() - IDADE_MINIMA_MS);
  let cursor: { criadoEm: Date; id: string } | null = null;
  let apagados = 0;
  let bytes = 0;
  for (;;) {
    const depois: SQL | undefined = cursor
      ? or(
          gt(arquivos.criadoEm, cursor.criadoEm),
          and(
            sql`${arquivos.criadoEm} = ${dataSql(cursor.criadoEm)}::timestamptz`,
            gt(arquivos.id, cursor.id),
          ),
        )
      : undefined;
    const lote: Lote = await comPlataforma(db, async (tx) => {
      const { fks, jsonb } = await colunas(tx);
      const semFk = fks.map((col) => {
        const { t, c } = ident(col);
        return sql`not exists (select 1 from ${t} where ${t}.${c} = ${arquivos.id})`;
      });
      const candidatos = await tx
        .select({
          id: arquivos.id,
          criadoEm: arquivos.criadoEm,
          caminho: arquivos.caminho,
          tamanho: arquivos.tamanho,
        })
        .from(arquivos)
        .where(and(lt(arquivos.criadoEm, limite), depois, ...semFk))
        .orderBy(asc(arquivos.criadoEm), asc(arquivos.id))
        .limit(LOTE);
      if (!candidatos.length) return { candidatos, apagados: [] };
      const citados = await citadosEmJsonb(
        tx,
        jsonb,
        candidatos.map((a) => a.id),
      );
      const soltos = candidatos.filter((a) => !citados.has(a.id) && RE_CAMINHO.test(a.caminho));
      const apagados = soltos.length
        ? await tx
            .delete(arquivos)
            .where(
              and(
                inArray(
                  arquivos.id,
                  soltos.map((a) => a.id),
                ),
                ...semFk,
              ),
            )
            .returning({ caminho: arquivos.caminho, tamanho: arquivos.tamanho })
        : [];
      return { candidatos, apagados };
    });
    // O disco só depois do commit: se a transação cair, o arquivo continua lá.
    for (const a of lote.apagados) {
      const alvo = resolve(raiz, a.caminho);
      if (!alvo.startsWith(raiz + sep)) continue;
      await unlink(alvo).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== 'ENOENT') throw e;
      });
      apagados += 1;
      bytes += a.tamanho;
    }
    const ultimo = lote.candidatos.at(-1);
    if (!ultimo || lote.candidatos.length < LOTE) return { apagados, bytes };
    cursor = { criadoEm: ultimo.criadoEm, id: ultimo.id };
  }
}
