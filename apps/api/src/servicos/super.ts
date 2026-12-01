/** Saúde da plataforma para o /super (PRD §5.6): backup e erros por rota. */
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Deps } from '../contexto.js';

const LIMITE_BACKUP_MS = 26 * 60 * 60_000;

/** A mesma leitura do alerta do worker: sem arquivo ou com data ruim, conta como atrasado. */
export async function situacaoBackup(backupDir: string, agora: Date) {
  const texto = await readFile(join(backupDir, 'ULTIMO_BACKUP'), 'utf8').catch(() => '');
  // <data ISO> <dump> arquivos=<...> cifrado=<sim|nao> (infra/backup/backup.sh).
  const [data = '', caminho = '', ...resto] = texto.trim().split(/\s+/);
  const ultimo = new Date(data);
  const idade = agora.getTime() - ultimo.getTime();
  const rel = /(diario|semanal)\/[^/]+$/.exec(caminho)?.[0];
  return {
    ultimoBackup: Number.isNaN(idade) ? null : ultimo.toISOString(),
    backupAtrasado: !(Math.abs(idade) <= LIMITE_BACKUP_MS),
    cifrado: resto.includes('cifrado=sim') ? true : resto.includes('cifrado=nao') ? false : null,
    tamanhoBytes: rel ? ((await stat(join(backupDir, rel)).catch(() => null))?.size ?? null) : null,
  };
}

/**
 * shortcut: erros 5xx contados na memória, desde que a API subiu. Trocar por uma tabela se o
 * histórico precisar sobreviver a um deploy.
 */
const erros = new WeakMap<Deps, Map<string, number>>();

/** `rota` é o modelo ("/api/unidades/:id"), nunca a URL. O 501 não é falha. */
export function contarErro(deps: Deps, rota: string | undefined, status: number): void {
  if (!rota || status < 500 || status === 501) return;
  const porRota = erros.get(deps) ?? new Map<string, number>();
  erros.set(deps, porRota.set(rota, (porRota.get(rota) ?? 0) + 1));
}

export function errosPorRota(deps: Deps) {
  return [...(erros.get(deps) ?? [])]
    .map(([rota, n]) => ({ rota, erros: n }))
    .sort((a, b) => b.erros - a.erros);
}
