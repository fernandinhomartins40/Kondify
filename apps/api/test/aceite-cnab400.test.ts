/**
 * PRD §19 (conector bancário): "CNAB 400: retorno de exemplo baixa as cobranças certas". O 240 está
 * em bancos.test.ts; aqui o retorno 400 do Itaú (fixture) passa pela rota e baixa só a cobrança
 * liquidada da conexão, uma única vez.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { comCondominio, comPlataforma, schema } from '@kondify/db';
import { configTeste } from '../src/app.js';
import { ID, ativarTotp, criarAmbiente, sessaoDe, type Ambiente } from './ajuda.js';
import { CONTA, unidadeId } from './financeiro-ajuda.js';

const { arquivos, cobrancas, cobrancaItens, lancamentos } = schema;

let amb: Ambiente;
let carlos: string;
beforeAll(async () => {
  amb = await criarAmbiente({
    rateLimit: false,
    config: configTeste({ arquivosDir: await mkdtemp(join(tmpdir(), 'kondify-cnab400-')) }),
  });
  await ativarTotp(amb, ID.carlos);
  amb.relogio.definir('2026-12-11T12:00:00-03:00');
  carlos = await sessaoDe(amb, ID.carlos, { doisFatores: true, reautenticado: true });
});
afterAll(() => amb.fechar());

const jardim = (nome: Parameters<Ambiente['chamar']>[0], corpo: object) =>
  amb.chamar(nome, { cookie: carlos, condominio: ID.jardim, corpo });
const noJardim = <T>(fn: Parameters<typeof comCondominio<T>>[2]) =>
  comCondominio(amb.banco.db, { condominioId: ID.jardim, usuarioId: null }, fn);
const ler = async (id: string) =>
  (
    await comPlataforma(amb.banco.db, (tx) =>
      tx.select().from(cobrancas).where(eq(cobrancas.id, id)),
    )
  )[0]!;

let seq = 0;
async function boleto(
  conexaoId: string | null,
  nossoNumero: string,
  valorCentavos: number,
  provedor: 'cnab400' | 'cnab240' = 'cnab400',
) {
  const [c] = await noJardim((tx) =>
    tx
      .insert(cobrancas)
      .values({
        condominioId: ID.jardim,
        unidadeId: unidadeId(0, '101'),
        competencia: `2031-0${++seq}`,
        vencimento: '2026-12-20',
        valorCentavos,
        status: 'registrada',
        provedor,
        conexaoId,
        nossoNumero,
        emitidaEm: amb.relogio.agora(),
      })
      .returning(),
  );
  await noJardim((tx) =>
    tx.insert(cobrancaItens).values({
      condominioId: ID.jardim,
      cobrancaId: c!.id,
      tipo: 'outro',
      descricao: 'Taxa de teste',
      valorCentavos,
    }),
  );
  return c!;
}

async function enviarArquivo(conteudo: string): Promise<string> {
  const id = crypto.randomUUID();
  const caminho = `${ID.jardim}/${id}.csv`;
  await mkdir(join(amb.config.arquivosDir, ID.jardim), { recursive: true });
  await writeFile(join(amb.config.arquivosDir, caminho), conteudo, 'latin1');
  const bytes = Buffer.from(conteudo, 'latin1');
  await noJardim((tx) =>
    tx.insert(arquivos).values({
      id,
      condominioId: ID.jardim,
      nomeOriginal: 'RETORNO400.RET',
      caminho,
      tipoMime: 'text/csv',
      tamanho: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      enviadoPor: ID.carlos,
    }),
  );
  return id;
}

it('400 (Itaú): baixa só a liquidada da conexão, uma vez; as outras não mudam', async () => {
  const r = await jardim('conexaoCriar', {
    contaFinanceiraId: CONTA,
    provedor: 'cnab400',
    bancoCnab: 'itau',
    credenciais: { agencia: '1234', conta: '56789', convenio: '4321', carteira: '9' },
  });
  expect(r.statusCode, r.body).toBe(200);
  const conexaoId = (r.json() as { id: string }).id;

  // 3001 liquidada pelo valor exato; 9999 não está no arquivo; o 3001 de outro provedor não é dela.
  const paga = await boleto(conexaoId, '3001', 35_075);
  const fora = await boleto(conexaoId, '9999', 35_075);
  const alheia = await boleto(null, '3001', 35_075, 'cnab240');

  const texto = readFileSync(
    fileURLToPath(
      new URL('../../../packages/bancos/fixtures/cnab400/retorno-itau.ret', import.meta.url),
    ),
    'latin1',
  );
  const resposta = await jardim('retornoEnviar', {
    conexaoId,
    arquivoId: await enviarArquivo(texto),
  });
  expect(resposta.statusCode, resposta.body).toBe(200);
  expect(resposta.json()).toMatchObject({ eventos: 3, baixas: 1 });

  expect((await ler(paga.id)).status).toBe('paga');
  expect((await ler(paga.id)).valorPagoCentavos).toBe(35_075);
  expect((await ler(fora.id)).status).toBe('registrada');
  expect((await ler(alheia.id)).status).toBe('registrada');
  const recebido = await comPlataforma(amb.banco.db, (tx) =>
    tx.select().from(lancamentos).where(eq(lancamentos.cobrancaId, paga.id)),
  );
  expect(
    recebido.reduce((s, l) => s + (l.tipo === 'receita' ? l.valorCentavos : -l.valorCentavos), 0),
  ).toBe(35_075);

  // O mesmo arquivo de novo não baixa outra vez.
  const repetido = await jardim('retornoEnviar', {
    conexaoId,
    arquivoId: await enviarArquivo(texto),
  });
  expect(repetido.statusCode).toBe(409);
  expect((await ler(paga.id)).status).toBe('paga');
});
