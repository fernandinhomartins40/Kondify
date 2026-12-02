/** `GET /arquivos/:id`: ter o id e um papel de gestão não basta para abrir arquivo restrito. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { comPlataforma, schema, type Transacao } from '@kondify/db';
import { idFixo } from '@kondify/db/seed';
import { ID, ativarTotp, criarAmbiente, sessaoDe, type Ambiente } from './ajuda.js';
import { edital } from './assembleias-ajuda.js';

let amb: Ambiente;
const sessoes: Record<string, string> = {};

beforeAll(async () => {
  amb = await criarAmbiente({ rateLimit: false });
  for (const quem of ['carlos', 'marta', 'rafael'] as const) {
    await ativarTotp(amb, ID[quem]);
    sessoes[quem] = await sessaoDe(amb, ID[quem], { doisFatores: true });
  }
  sessoes.julia = await sessaoDe(amb, ID.julia);
  sessoes.pedro = await sessaoDe(amb, ID.pedro);
});
afterAll(async () => {
  await amb.fechar();
});

async function enviar(quem: string): Promise<string> {
  const r = await amb.app.inject({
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
  expect(r.statusCode, r.body).toBe(200);
  return r.json().id as string;
}

const gravar = (fn: (tx: Transacao) => Promise<unknown>) => comPlataforma(amb.banco.db, fn);

/** Status de cada pessoa ao baixar o arquivo pelo id. */
async function quemBaixa(id: string, pessoas: string[]) {
  const status: Record<string, number> = {};
  for (const p of pessoas) {
    const r = await amb.chamar('arquivoBaixar', {
      cookie: sessoes[p],
      condominio: ID.jardim,
      params: { id },
    });
    status[p] = r.statusCode;
  }
  return status;
}

const ocorrencia = (foto: string, privada: boolean) =>
  gravar((tx) =>
    tx.insert(schema.ocorrencias).values({
      condominioId: ID.jardim,
      autorUsuarioId: ID.julia,
      categoria: 'outros',
      descricao: 'Teste',
      fotos: [foto],
      privada,
    }),
  );

async function documento(quem: string, visibilidade: string) {
  const arquivoId = await enviar(quem);
  const id = randomUUID();
  await gravar((tx) =>
    tx.insert(schema.documentos).values({
      id,
      condominioId: ID.jardim,
      titulo: 'Teste',
      pasta: 'outros',
      visibilidade,
      hashSha256: 'a'.repeat(64),
      arquivoId,
      criadoPor: ID[quem as 'carlos'],
    }),
  );
  return { id, arquivoId };
}

it('foto de ocorrência privada: só o autor e o síndico', async () => {
  const privada = await enviar('julia');
  await ocorrencia(privada, true);
  expect(await quemBaixa(privada, ['julia', 'carlos', 'marta', 'rafael', 'pedro'])).toEqual({
    julia: 200,
    carlos: 200,
    marta: 404,
    rafael: 404,
    pedro: 404,
  });
  const publica = await enviar('julia');
  await ocorrencia(publica, false);
  expect(await quemBaixa(publica, ['marta', 'rafael'])).toEqual({ marta: 200, rafael: 200 });
});

it('documento da gestão: conselho e contador não abrem, mas quem vai assinar abre', async () => {
  const gestao = await documento('carlos', 'gestao');
  expect(await quemBaixa(gestao.arquivoId, ['carlos', 'marta', 'rafael', 'julia'])).toEqual({
    carlos: 200,
    marta: 404,
    rafael: 404,
    julia: 404,
  });
  await gravar((tx) =>
    tx.insert(schema.documentoSignatarios).values(
      [ID.marta, ID.julia].map((usuarioId) => ({
        condominioId: ID.jardim,
        documentoId: gestao.id,
        usuarioId,
      })),
    ),
  );
  expect(await quemBaixa(gestao.arquivoId, ['marta', 'rafael'])).toEqual({
    marta: 200,
    rafael: 404,
  });
  // O morador que vai assinar baixa pela rota de documentos.
  const params = { id: gestao.id };
  const baixar = (quem: string) =>
    amb.chamar('documentoBaixar', { cookie: sessoes[quem], condominio: ID.jardim, params });
  expect((await baixar('julia')).statusCode).toBe(200);
  expect((await baixar('pedro')).statusCode).toBe(404);

  const conselho = await documento('carlos', 'conselho');
  expect(await quemBaixa(conselho.arquivoId, ['marta', 'rafael'])).toEqual({
    marta: 200,
    rafael: 200,
  });
});

it('arquivo sem vínculo continua disponível para quem lê os arquivos do condomínio', async () => {
  const id = await enviar('carlos');
  expect(await quemBaixa(id, ['marta', 'rafael', 'julia'])).toEqual({
    marta: 200,
    rafael: 200,
    julia: 404,
  });
});

it('remessa (tem CPFs) não sai por esta rota nem para o síndico', async () => {
  const arquivoId = await enviar('carlos');
  await gravar(async (tx) => {
    const conexaoId = randomUUID();
    await tx.insert(schema.conexoesBancarias).values({
      id: conexaoId,
      condominioId: ID.jardim,
      contaFinanceiraId: idFixo('conta:jardim:corrente'),
      provedor: 'simulado',
      credenciaisCifradas: 'x',
      chaveVersao: 1,
      criadoPor: ID.carlos,
    });
    await tx.insert(schema.remessasCnab).values({
      condominioId: ID.jardim,
      conexaoId,
      nomeArquivo: 'teste.rem',
      arquivoId,
      quantidade: 1,
      criadoPor: ID.carlos,
    });
  });
  expect(await quemBaixa(arquivoId, ['carlos', 'rafael'])).toEqual({ carlos: 404, rafael: 404 });

  // Nem vira documento de lançamento (que pode ser público) nem entra na exportação ao contador.
  const lancamento = {
    contaFinanceiraId: idFixo('conta:jardim:corrente'),
    planoContaId: idFixo('plano:jardim:2.8'),
    tipo: 'despesa',
    valorCentavos: 100,
    data: '2026-11-10',
    historico: 'Com remessa',
  };
  const recusado = await amb.chamar('lancamentoCriar', {
    cookie: sessoes.carlos,
    condominio: ID.jardim,
    corpo: { ...lancamento, documentoArquivoId: arquivoId, anexoPublico: true },
  });
  expect(recusado.statusCode).toBe(400);
  await gravar((tx) =>
    tx.insert(schema.lancamentos).values({
      ...lancamento,
      condominioId: ID.jardim,
      documentoId: arquivoId,
      criadoPor: ID.carlos,
    }),
  );
  const e = await amb.chamar('exportacaoContador', {
    cookie: sessoes.carlos,
    condominio: ID.jardim,
    corpo: { competencia: '2026-11', colunas: ['historico', 'documento'] },
  });
  expect(e.statusCode, e.body).toBe(200);
  const csv = await amb.chamar('exportacaoBaixar', {
    cookie: sessoes.carlos,
    condominio: ID.jardim,
    params: { id: e.json().id },
    query: { formato: 'csv' },
  });
  expect(csv.body).toContain('"Com remessa";""');
  expect(csv.body).not.toContain('teste.rem');
});

it('documento de lançamento e anexo do edital: só arquivo enviado pela própria pessoa', async () => {
  const daMoradora = await enviar('julia');
  const lancamento = await amb.chamar('lancamentoCriar', {
    cookie: sessoes.carlos,
    condominio: ID.jardim,
    corpo: {
      contaFinanceiraId: idFixo('conta:jardim:corrente'),
      planoContaId: idFixo('plano:jardim:2.8'),
      tipo: 'despesa',
      valorCentavos: 100,
      data: '2026-11-10',
      historico: 'Arquivo alheio',
      documentoArquivoId: daMoradora,
      anexoPublico: true,
    },
  });
  expect(lancamento.statusCode).toBe(400);
  const assembleia = await amb.chamar('assembleiaCriar', {
    cookie: sessoes.carlos,
    condominio: ID.jardim,
    corpo: edital({ anexoIds: [daMoradora] }),
  });
  expect([assembleia.statusCode, assembleia.json().campos]).toEqual([
    400,
    { anexoIds: 'Arquivo inválido.' },
  ]);
});
