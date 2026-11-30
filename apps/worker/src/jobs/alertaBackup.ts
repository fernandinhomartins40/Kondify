/**
 * Alerta de backup (lição A-03): se o último sucesso (`ULTIMO_BACKUP`, gravado pelo backup.sh)
 * tiver mais de 26 h, registra erro no log e manda um e-mail por dia a cada superadmin.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { and, eq, isNull } from 'drizzle-orm';
import { comPlataforma, schema, type BancoDados } from '@kondify/db';
import { diaEmSaoPaulo } from '@kondify/shared';
import type { Log } from '../log.js';
import { emailNotificacao } from '../modelos.js';

const { jobs, usuarios } = schema;
const LIMITE_MS = 26 * 60 * 60_000;

/** `true` = backup em dia (ou sem pasta de backup configurada, como em dev). */
export async function verificarBackup(
  db: BancoDados,
  log: Log,
  agora: Date,
  d: { backupDir: string | undefined; appUrl: string },
): Promise<boolean> {
  if (!d.backupDir) return true;
  // Sem arquivo, ou com uma data que não dá para ler, conta como atrasado.
  const texto = await readFile(join(d.backupDir, 'ULTIMO_BACKUP'), 'utf8').catch(() => '');
  const ultimo = new Date(texto.trim().split(/\s+/)[0] ?? '');
  const idade = agora.getTime() - ultimo.getTime();
  // Data muito no futuro também é suspeita (relógio errado esconderia o atraso).
  if (Math.abs(idade) <= LIMITE_MS) return true;

  const horas = Number.isNaN(idade) ? null : Math.floor(idade / 3_600_000);
  log.error({ job: 'vigilancia', horas }, 'backup atrasado (mais de 26 h sem sucesso)');
  await comPlataforma(db, async (tx) => {
    const destinatarios = await tx
      .select({ id: usuarios.id, email: usuarios.email, nome: usuarios.nome })
      .from(usuarios)
      .where(and(eq(usuarios.papelPlataforma, 'superadmin'), isNull(usuarios.anonimizadoEm)));
    if (!destinatarios.length) return;
    await tx
      .insert(jobs)
      .values(
        destinatarios.map((u) => ({
          tipo: 'email.enviar',
          chaveUnica: `alerta-backup:${diaEmSaoPaulo(agora)}:${u.id}`,
          executarEm: agora,
          payload: emailNotificacao({
            para: u.email,
            nome: u.nome,
            titulo: 'Kondify: backup atrasado',
            corpo: `${horas === null ? 'Não há registro de backup concluído.' : `O último backup concluído tem ${horas} horas.`} Verifique o worker e a pasta de backups na VPS.`,
            appUrl: d.appUrl,
          }),
        })),
      )
      .onConflictDoNothing({ target: jobs.chaveUnica });
  });
  return false;
}
