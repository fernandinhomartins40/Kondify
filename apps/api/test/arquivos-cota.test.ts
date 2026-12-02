/** D57: cota de envio por pessoa (24 h) e por condomínio, conferida antes de gravar no disco. */
import { randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { comPlataforma, schema, type Transacao } from '@kondify/db';
import { ID, criarAmbiente, sessaoDe, type Ambiente } from './ajuda.js';

const MB = 1024 * 1024;
const HORA = 3_600_000;
let amb: Ambiente;
const sessoes: Record<string, string> = {};

beforeAll(async () => {
  amb = await criarAmbiente({ rateLimit: false });
  await gravar((tx) =>
    tx
      .update(schema.usuarios)
      .set({ email: 'demo.pedro@kondify.test' })
      .where(eq(schema.usuarios.id, ID.pedro)),
  );
  sessoes.julia = await sessaoDe(amb, ID.julia);
  sessoes.pedro = await sessaoDe(amb, ID.pedro);
});
afterAll(() => amb.fechar());

const gravar = (fn: (tx: Transacao) => Promise<unknown>) => comPlataforma(amb.banco.db, fn);

const enviar = (quem: string) =>
  amb.app.inject({
    method: 'POST',
    url: '/api/arquivos',
    headers: {
      cookie: sessoes[quem],
      'x-condominio': ID.jardim,
      'x-requested-with': 'kondify',
      'content-type': 'multipart/form-data; boundary=limite',
    },
    payload:
      '--limite\r\nContent-Disposition: form-data; name="arquivo"; filename="p.pdf"\r\n' +
      'Content-Type: application/pdf\r\n\r\n%PDF-1.4 teste\r\n--limite--\r\n',
  });

/** Registro de um envio anterior (só o tamanho conta; nada no disco). */
const jaEnviado = (enviadoPor: string | null, tamanho: number, criadoEm = amb.relogio.agora()) =>
  gravar((tx) =>
    tx
      .insert(schema.arquivos)
      .values({
        condominioId: ID.jardim,
        nomeOriginal: 'x.pdf',
        caminho: `${ID.jardim}/${randomUUID()}.pdf`,
        tipoMime: 'application/pdf',
        tamanho,
        sha256: 'x',
        enviadoPor,
        criadoEm,
      })
      .returning({ id: schema.arquivos.id }),
  ) as Promise<{ id: string }[]>;

const noDisco = () => {
  try {
    return readdirSync(join(amb.config.arquivosDir, ID.jardim)).length;
  } catch {
    return 0;
  }
};

it('conta da demonstração tem cota bem menor', async () => {
  expect((await enviar('pedro')).statusCode).toBe(200);
  await jaEnviado(ID.pedro, 20 * MB);
  const r = await enviar('pedro');
  expect(r.statusCode).toBe(413);
  expect(r.json().erro).toContain('20 MB');
  // A cota menor do condomínio (200 MB) vale só para quem usa a demonstração.
  await jaEnviado(null, 200 * MB);
  expect((await enviar('julia')).statusCode).toBe(200);
});

it('recusa acima da cota de 24 h da pessoa, sem gravar no disco', async () => {
  expect((await enviar('julia')).statusCode).toBe(200);
  const [ontem] = await jaEnviado(ID.julia, 300 * MB);
  const antes = noDisco();
  const r = await enviar('julia');
  expect(r.statusCode).toBe(413);
  expect(r.json().erro).toContain('300 MB de arquivos enviados em 24 horas');
  expect(noDisco()).toBe(antes);
  // O que foi enviado há mais de 24 h não conta mais.
  await gravar((tx) =>
    tx
      .update(schema.arquivos)
      .set({ criadoEm: new Date(amb.relogio.agora().getTime() - 25 * HORA) })
      .where(eq(schema.arquivos.id, ontem!.id)),
  );
  expect((await enviar('julia')).statusCode).toBe(200);
});

it('recusa quando o espaço do condomínio acaba', async () => {
  for (let i = 0; i < 3; i++) await jaEnviado(null, 2000 * MB);
  const r = await enviar('julia');
  expect(r.statusCode).toBe(413);
  expect(r.json().erro).toContain('espaço de arquivos deste condomínio acabou');
});
