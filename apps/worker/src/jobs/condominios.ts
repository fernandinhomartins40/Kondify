/** Varredura entre condomínios: a falha de um não impede os outros. */
import { and, asc, gt, ne } from 'drizzle-orm';
import { comPlataforma, schema, type BancoDados } from '@kondify/db';
import { descreverErro } from '../fila.js';
import type { Log } from '../log.js';

const { condominios } = schema;
const PAGINA = 100;

/** Chama `fn` para cada condomínio não cancelado. Falso se algum falhou. */
export async function paraCadaCondominio(
  db: BancoDados,
  log: Log,
  job: string,
  fn: (condominioId: string) => Promise<void>,
): Promise<boolean> {
  let ok = true;
  let ultimo: string | undefined;
  for (;;) {
    const pagina = await comPlataforma(db, (tx) =>
      tx
        .select({ id: condominios.id })
        .from(condominios)
        .where(
          and(
            ne(condominios.statusAssinatura, 'cancelada'),
            ultimo ? gt(condominios.id, ultimo) : undefined,
          ),
        )
        .orderBy(asc(condominios.id))
        .limit(PAGINA),
    );
    for (const { id } of pagina) {
      try {
        await fn(id);
      } catch (e) {
        ok = false;
        log.error({ job, condominioId: id, erro: descreverErro(e) }, 'falha num condomínio');
      }
    }
    if (pagina.length < PAGINA) return ok;
    ultimo = pagina.at(-1)!.id;
  }
}
