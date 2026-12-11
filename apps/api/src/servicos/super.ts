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

const LIMITE_COPIA_MS = 50 * 60 * 60_000;
const LIMITE_COPIA_FALHA_MS = 8 * 24 * 60 * 60_000;

/**
 * Recibo da cópia para fora da VPS (infra/backup/copia-externa.sh, ACEITE 30), que a máquina da
 * cópia grava na pasta de backups: <data ISO> arquivos=<n> decifra=<ok|nao_testado>.
 * Sem recibo, `ultimaCopia` é null; a cópia roda 1 vez por dia, então mais de 50 h é atraso.
 */
export async function situacaoCopiaExterna(backupDir: string, agora: Date) {
  const texto = await readFile(join(backupDir, 'ULTIMA_COPIA_EXTERNA'), 'utf8').catch(() => '');
  const [data = '', ...resto] = texto.trim().split(/\s+/);
  const ultima = new Date(data);
  const idade = agora.getTime() - ultima.getTime();
  if (Number.isNaN(idade))
    return { ultimaCopia: null, arquivos: null, decifra: null, idadeMs: null };
  const arquivos = Number(
    /^arquivos=(\d+)$/.exec(resto.find((x) => x.startsWith('arquivos=')) ?? '')?.[1],
  );
  const decifra = resto.includes('decifra=ok')
    ? 'ok'
    : resto.includes('decifra=nao_testado')
      ? 'nao_testado'
      : null;
  return {
    ultimaCopia: ultima.toISOString(),
    arquivos: Number.isFinite(arquivos) ? arquivos : null,
    decifra,
    idadeMs: idade,
  } as const;
}

export function copiaExternaAtrasada(idadeMs: number | null) {
  if (idadeMs === null) return 'sem_copia' as const;
  if (Math.abs(idadeMs) > LIMITE_COPIA_FALHA_MS) return 'muito_atrasada' as const;
  return Math.abs(idadeMs) > LIMITE_COPIA_MS ? ('atrasada' as const) : ('em_dia' as const);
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
