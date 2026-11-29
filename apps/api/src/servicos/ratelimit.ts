/**
 * Rate limit PERSISTENTE na tabela `tentativas_acesso` (PRD §13.1, lição R1-10 do Fuse Aprova):
 * sobrevive a reinício e deploy, por IP e por conta. Cada operação é um único
 * `insert … on conflict` (atômico): requisições simultâneas não escapam do limite.
 *
 * Dois usos da mesma tabela, com chaves separadas:
 * - `consumirLimite`: janela fixa que conta TODA requisição (limites `por: 'ip' | 'usuario'` do
 *   registro `ROTAS`): `rl:<balde>:<ip|u>:<quem>`.
 * - `registrarFalha`/`bloqueioAtivo`: conta só FALHAS e bloqueia ao atingir o máximo
 *   (`por: 'conta'`, ex.: TOTP 5 erros → 15 min; login 5 falhas/15 min por conta com bloqueio
 *   progressivo): `falha:<balde>:<quem>`.
 *
 * Também guarda o último passo TOTP aceito por conta (`totp-passo:<usuarioId>`), para o mesmo
 * código não valer duas vezes (o schema não tem coluna própria; ver relatório da A2).
 */
import { eq, sql, type SQL } from 'drizzle-orm';
import { dataSql, schema, uuidv7, type Transacao } from '@kondify/db';
import { apagar } from '../http/banco.js';

const { tentativasAcesso } = schema;

const MAX_BLOQUEIO_MS = 24 * 60 * 60_000;

/** Linhas de `execute` no postgres.js (array) e no PGlite (`{ rows }`). */
export async function consultar<T>(tx: Transacao, q: SQL): Promise<T[]> {
  const r = (await tx.execute(q)) as unknown;
  return Array.isArray(r) ? (r as T[]) : ((r as { rows?: T[] }).rows ?? []);
}

export interface ResultadoLimite {
  n: number;
  janelaFim: Date;
  permitido: boolean;
}

/** Conta uma requisição no balde `chave`; `permitido` = ainda cabe em `max` por `janelaMs`. */
export async function consumirLimite(
  tx: Transacao,
  chave: string,
  max: number,
  janelaMs: number,
  agora: Date,
): Promise<ResultadoLimite> {
  const vencida = dataSql(new Date(agora.getTime() - janelaMs));
  const ag = dataSql(agora);
  const [r] = await consultar<{ contador: number; janela_inicio: string | Date }>(
    tx,
    sql`insert into tentativas_acesso as t (id, chave, contador, janela_inicio, atualizado_em)
        values (${uuidv7()}, ${chave}, 1, ${ag}::timestamptz, ${ag}::timestamptz)
        on conflict (chave) do update set
          contador = case when t.janela_inicio <= ${vencida}::timestamptz then 1 else t.contador + 1 end,
          janela_inicio = case when t.janela_inicio <= ${vencida}::timestamptz
                               then excluded.janela_inicio else t.janela_inicio end,
          atualizado_em = excluded.atualizado_em
        returning contador, janela_inicio`,
  );
  const n = Number(r?.contador ?? 1);
  const inicio = new Date(r?.janela_inicio ?? agora);
  return { n, janelaFim: new Date(inicio.getTime() + janelaMs), permitido: n <= max };
}

/** Fim do bloqueio vigente da chave, ou null. */
export async function bloqueioAtivo(
  tx: Transacao,
  chave: string,
  agora: Date,
): Promise<Date | null> {
  const [l] = await tx
    .select({ ate: tentativasAcesso.bloqueadoAte })
    .from(tentativasAcesso)
    .where(eq(tentativasAcesso.chave, chave));
  return l?.ate && l.ate > agora ? l.ate : null;
}

export interface RegraFalhas {
  max: number;
  janelaMs: number;
  /** Bloqueio dobra a cada novo bloqueio seguido (até 24 h); senão, dura `janelaMs`. */
  progressivo?: boolean;
}

/**
 * Conta uma falha. Ao atingir `max` falhas na janela, bloqueia a chave (15 min, 30, 60… no
 * modo progressivo) e devolve o fim do bloqueio.
 */
export async function registrarFalha(
  tx: Transacao,
  chave: string,
  regra: RegraFalhas,
  agora: Date,
): Promise<{ falhas: number; bloqueadoAte: Date | null }> {
  const vencida = dataSql(new Date(agora.getTime() - regra.janelaMs));
  const ag = dataSql(agora);
  const [r] = await consultar<{ contador: number; falhas_seguidas: number }>(
    tx,
    sql`insert into tentativas_acesso as t
          (id, chave, contador, janela_inicio, falhas_seguidas, atualizado_em)
        values (${uuidv7()}, ${chave}, 1, ${ag}::timestamptz, 1, ${ag}::timestamptz)
        on conflict (chave) do update set
          contador = case when t.janela_inicio <= ${vencida}::timestamptz then 1 else t.contador + 1 end,
          janela_inicio = case when t.janela_inicio <= ${vencida}::timestamptz
                               then excluded.janela_inicio else t.janela_inicio end,
          falhas_seguidas = t.falhas_seguidas + 1,
          atualizado_em = excluded.atualizado_em
        returning contador, falhas_seguidas`,
  );
  const n = Number(r?.contador ?? 1);
  const seguidas = Number(r?.falhas_seguidas ?? 1);
  if (n < regra.max) return { falhas: n, bloqueadoAte: null };
  const bloqueiosAnteriores = Math.max(0, Math.floor(seguidas / regra.max) - 1);
  const duracao = regra.progressivo
    ? Math.min(regra.janelaMs * 2 ** Math.min(bloqueiosAnteriores, 16), MAX_BLOQUEIO_MS)
    : regra.janelaMs;
  const ate = new Date(agora.getTime() + duracao);
  await tx
    .update(tentativasAcesso)
    .set({ bloqueadoAte: ate, contador: 0, janelaInicio: agora, atualizadoEm: agora })
    .where(eq(tentativasAcesso.chave, chave));
  return { falhas: n, bloqueadoAte: ate };
}

/** Zera falhas e bloqueio (sucesso). */
export async function zerarFalhas(tx: Transacao, chave: string): Promise<void> {
  await apagar(tx, tentativasAcesso).where(eq(tentativasAcesso.chave, chave));
}

/* ------------------------------------------------------- passo TOTP usado */

const chavePasso = (usuarioId: string) => `totp-passo:${usuarioId}`;

export async function ultimoPassoTotp(tx: Transacao, usuarioId: string): Promise<number | null> {
  const [l] = await tx
    .select({ c: tentativasAcesso.contador })
    .from(tentativasAcesso)
    .where(eq(tentativasAcesso.chave, chavePasso(usuarioId)));
  return l ? l.c : null;
}

/** Grava o passo aceito só se for maior que o último (condicional: código não vale duas vezes). */
export async function gravarPassoTotp(
  tx: Transacao,
  usuarioId: string,
  passo: number,
  agora: Date,
): Promise<boolean> {
  const ag = dataSql(agora);
  const r = await consultar<{ contador: number }>(
    tx,
    sql`insert into tentativas_acesso as t (id, chave, contador, janela_inicio, atualizado_em)
        values (${uuidv7()}, ${chavePasso(usuarioId)}, ${passo}, ${ag}::timestamptz, ${ag}::timestamptz)
        on conflict (chave) do update set contador = excluded.contador, atualizado_em = excluded.atualizado_em
        where t.contador < excluded.contador
        returning contador`,
  );
  return r.length === 1;
}

/** Apaga contadores parados há mais de 2 dias e sem bloqueio vigente (worker, limpeza diária). */
export async function limparTentativas(tx: Transacao, agora: Date): Promise<number> {
  const corte = dataSql(new Date(agora.getTime() - 2 * MAX_BLOQUEIO_MS));
  const ag = dataSql(agora);
  const r = await consultar<{ id: string }>(
    tx,
    sql`delete from tentativas_acesso
        where atualizado_em < ${corte}::timestamptz
          and (bloqueado_ate is null or bloqueado_ate < ${ag}::timestamptz)
        returning id`,
  );
  return r.length;
}

/** "em 12 minutos" / "em 1 minuto" até `fim`. */
export function minutosAte(fim: Date, agora: Date): string {
  const min = Math.max(1, Math.ceil((fim.getTime() - agora.getTime()) / 60_000));
  return min === 1 ? 'em 1 minuto' : `em ${min} minutos`;
}
