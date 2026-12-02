/** D57: arquivo enviado e nunca usado sai do disco e do banco depois de 24 h; o resto fica. */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { schema } from '@kondify/db';
import { criarBancoTeste, type BancoTeste } from '@kondify/db/teste';
import { apagarArquivosSoltos } from '../src/jobs/arquivosSoltos.js';
import { AGORA, depois, inserirJob } from './apoio.js';

const s = schema;
const HORA = 3_600_000;
let b: BancoTeste;
let condominioId: string;
let usuarioId: string;
const dir = mkdtempSync(join(tmpdir(), 'kondify-arquivos-'));

beforeAll(async () => {
  b = await criarBancoTeste({ seed: true });
  const [c] = await b.db.select().from(s.condominios).limit(1);
  const [u] = await b.db.select().from(s.usuarios).limit(1);
  condominioId = c!.id;
  usuarioId = u!.id;
  mkdirSync(join(dir, condominioId));
});
afterAll(() => b.fechar());

async function arquivo(criadoEm: Date) {
  const caminho = `${condominioId}/${randomUUID()}.pdf`;
  writeFileSync(join(dir, caminho), '%PDF-1.4');
  const [a] = await b.db
    .insert(s.arquivos)
    .values({
      condominioId,
      nomeOriginal: 'a.pdf',
      caminho,
      tipoMime: 'application/pdf',
      tamanho: 8,
      sha256: 'x',
      enviadoPor: usuarioId,
      criadoEm,
    })
    .returning();
  return a!;
}

const existe = async (id: string) =>
  (await b.db.select().from(s.arquivos)).some((a) => a.id === id);

it('apaga só o solto antigo; FK, jsonb (anexos, payload) e os recentes ficam', async () => {
  const velho = depois(-25 * HORA);
  const solto = await arquivo(velho);
  const recente = await arquivo(depois(-23 * HORA));
  const daImportacao = await arquivo(velho);
  const doComunicado = await arquivo(velho);
  const doJob = await arquivo(velho);
  await b.db.insert(s.importacoes).values({
    condominioId,
    tipo: 'unidades_moradores',
    arquivoId: daImportacao.id,
    criadoPor: usuarioId,
  });
  await b.db.insert(s.comunicados).values({
    condominioId,
    titulo: 't',
    corpo: 'c',
    publico: 'todos',
    anexos: [doComunicado.id],
    criadoPor: usuarioId,
  });
  await inserirJob(b.db, { tipo: 'teste', payload: { dentro: { arquivoId: doJob.id } } });

  expect(await apagarArquivosSoltos(b.db, dir, AGORA)).toEqual({ apagados: 1, bytes: 8 });
  expect(await existe(solto.id)).toBe(false);
  expect(existsSync(join(dir, solto.caminho))).toBe(false);
  for (const a of [recente, daImportacao, doComunicado, doJob]) {
    expect(await existe(a.id)).toBe(true);
    expect(existsSync(join(dir, a.caminho))).toBe(true);
  }
  // Repetir não muda nada; arquivo que já sumiu do disco não trava a limpeza.
  expect(await apagarArquivosSoltos(b.db, dir, AGORA)).toEqual({ apagados: 0, bytes: 0 });
  const semDisco = await arquivo(velho);
  await b.db
    .update(s.arquivos)
    .set({ caminho: `${condominioId}/${randomUUID()}.pdf` })
    .where(eq(s.arquivos.id, semDisco.id));
  expect((await apagarArquivosSoltos(b.db, dir, AGORA)).apagados).toBe(1);
});
