/**
 * Módulo de bancos na API (PRD §8, §14, §19): credenciais, webhook e retorno CNAB. Nenhum teste usa
 * rede: o que fala com o banco é o worker (apps/worker/test/bancos.test.ts).
 */
import { createSign, generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CABECALHO_ASSINATURA_SIMULADO, hmacSha256Hex } from '@kondify/bancos';
import { comCondominio, comPlataforma, schema } from '@kondify/db';
import { idFixo } from '@kondify/db/seed';
import { lerCredenciais } from '@kondify/financeiro/bancosConexao';
import { processarEvento } from '@kondify/financeiro/bancosEventos';
import { bloqueadas, encerrarBoleto } from '@kondify/financeiro/financeiroBanco';
import { configTeste } from '../src/app.js';
import { sha256 } from '../src/servicos/arquivos.js';
import { ID, ativarTotp, criarAmbiente, sessaoDe, type Ambiente } from './ajuda.js';
import { CONTA, unidadeId } from './financeiro-ajuda.js';

const { arquivos, auditoria, cobrancas, conciliacaoPendencias } = schema;
const { conexoesBancarias, eventosBancarios, jobs, lancamentos, retornosCnab } = schema;

const CONTA_AURORA = idFixo('conta:aurora:corrente');
const SEGREDO = 'segredo-do-webhook-simulado-123';
const API_KEY = 'chave-sicredi-super-secreta-987';
const TOKEN = randomBytes(32).toString('base64url');

let amb: Ambiente;
let carlos: string;
let beatriz: string;
const logs: string[] = [];

beforeAll(async () => {
  const arquivosDir = await mkdtemp(join(tmpdir(), 'kondify-bancos-'));
  amb = await criarAmbiente({
    rateLimit: false,
    config: configTeste({ arquivosDir }),
    logger: { level: 'trace', stream: { write: (linha: string) => void logs.push(linha) } },
  });
  for (const id of [ID.carlos, ID.marta, ID.beatriz]) await ativarTotp(amb, id);
  carlos = await sessaoDe(amb, ID.carlos, { doisFatores: true, reautenticado: true });
  beatriz = await sessaoDe(amb, ID.beatriz, { doisFatores: true, reautenticado: true });
});
afterAll(() => amb.fechar());

type Nome = Parameters<Ambiente['chamar']>[0];
const jardim = (nome: Nome, c: object = {}, cookie = carlos) =>
  amb.chamar(nome, { cookie, condominio: ID.jardim, ...c });
const aurora = (nome: Nome, c: object = {}) =>
  amb.chamar(nome, { cookie: beatriz, condominio: ID.aurora, ...c });
const noJardim = <T>(fn: Parameters<typeof comCondominio<T>>[2]) =>
  comCondominio(amb.banco.db, { condominioId: ID.jardim, usuarioId: null }, fn);
const tudo = <T>(fn: Parameters<typeof comPlataforma<T>>[1]) => comPlataforma(amb.banco.db, fn);

const SICREDI = {
  apiKey: API_KEY,
  codigoAcesso: 'codigo-de-acesso-secreto-555',
  cooperativa: '0100',
  posto: '02',
  codigoBeneficiario: '12345',
  tokenWebhook: TOKEN,
};
const criar = async (provedor: string, credenciais: object, extra: object = {}) => {
  const r = await jardim('conexaoCriar', {
    corpo: { contaFinanceiraId: CONTA, provedor, credenciais, ...extra },
  });
  expect(r.statusCode, r.body).toBe(200);
  return r.json() as { id: string; urlWebhook: string | null; camposPreenchidos: string[] };
};
const conexaoNoBanco = async (id: string) => {
  const [c] = await tudo((tx) =>
    tx.select().from(conexoesBancarias).where(eq(conexoesBancarias.id, id)),
  );
  return c!;
};
let seq = 0;
/** Cobrança avulsa emitida e com boleto na conexão. */
const criarCobranca = async (dados: Partial<typeof cobrancas.$inferInsert> = {}) => {
  const [c] = await noJardim((tx) =>
    tx
      .insert(cobrancas)
      .values({
        condominioId: ID.jardim,
        unidadeId: unidadeId(0, '101'),
        competencia: `2030-0${(seq++ % 9) + 1}`,
        vencimento: '2026-11-25',
        valorCentavos: 35_075,
        status: 'registrada',
        emitidaEm: amb.relogio.agora(),
        ...dados,
      })
      .returning(),
  );
  await noJardim((tx) =>
    tx.insert(schema.cobrancaItens).values({
      condominioId: ID.jardim,
      cobrancaId: c!.id,
      tipo: 'outro',
      descricao: 'Taxa de teste',
      valorCentavos: c!.valorCentavos,
    }),
  );
  return c!;
};
const lerCobranca = async (id: string) => {
  const [c] = await tudo((tx) => tx.select().from(cobrancas).where(eq(cobrancas.id, id)));
  return c!;
};
const pendenciasDe = (id: string) =>
  tudo((tx) =>
    tx.select().from(conciliacaoPendencias).where(eq(conciliacaoPendencias.cobrancaId, id)),
  );
const totalRecebido = async (id: string) =>
  (await tudo((tx) => tx.select().from(lancamentos).where(eq(lancamentos.cobrancaId, id)))).reduce(
    (s, l) => s + (l.tipo === 'receita' ? l.valorCentavos : -l.valorCentavos),
    0,
  );

/* ---------------------------------------------------------- certificado de teste */

/** Certificado autoassinado feito na hora: nenhuma chave privada no repositório. */
function gerarCertificado() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const der = (tag: number, ...partes: Buffer[]) => {
    const corpo = Buffer.concat(partes);
    const n = corpo.length;
    const tamanho = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255];
    return Buffer.concat([Buffer.from([tag, ...tamanho]), corpo]);
  };
  // sha256WithRSAEncryption e nome comum (CN).
  const algoritmo = der(0x30, Buffer.from('06092a864886f70d01010b0500', 'hex'));
  const cn = der(0x30, Buffer.from('0603550403', 'hex'), der(0x0c, Buffer.from('teste')));
  const nome = der(0x30, der(0x31, cn));
  const data = (d: string) => der(0x17, Buffer.from(d));
  const tbs = der(
    0x30,
    der(0x02, Buffer.from([1])),
    algoritmo,
    nome,
    der(0x30, data('250101000000Z'), data('450101000000Z')),
    nome,
    publicKey.export({ type: 'spki', format: 'der' }),
  );
  const assinatura = createSign('sha256').update(tbs).sign(privateKey);
  const bytes = der(0x30, tbs, algoritmo, der(0x03, Buffer.from([0]), assinatura));
  const linhas = bytes.toString('base64').match(/.{1,64}/g)!;
  return {
    certificado: `-----BEGIN CERTIFICATE-----\n${linhas.join('\n')}\n-----END CERTIFICATE-----`,
    chavePrivada: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
}

async function gravar(conteudo: string | Buffer, nome: string, enviadoPor = ID.carlos) {
  const id = crypto.randomUUID();
  const caminho = `${ID.jardim}/${id}.csv`;
  const absoluto = join(amb.config.arquivosDir, caminho);
  await mkdir(join(amb.config.arquivosDir, ID.jardim), { recursive: true });
  await writeFile(absoluto, conteudo);
  const bytes = Buffer.from(conteudo);
  await noJardim((tx) =>
    tx.insert(arquivos).values({
      id,
      condominioId: ID.jardim,
      nomeOriginal: nome,
      caminho,
      tipoMime: 'text/csv',
      tamanho: bytes.length,
      sha256: sha256(bytes),
      enviadoPor,
    }),
  );
  return { id, absoluto };
}

/* ------------------------------------------------------------------ conexões */

describe('conexões', () => {
  it('cifra a credencial por conexão e nunca a devolve, audita, enfileira ou registra em log', async () => {
    const criada = await criar('sicredi', SICREDI);
    expect(criada.camposPreenchidos).toEqual(Object.keys(SICREDI).sort());
    expect(criada.urlWebhook).toMatch(new RegExp(`/webhooks/bancos/sicredi/${criada.id}$`));
    const params = { id: criada.id };
    const respostas = [
      await jardim('conexoesListar'),
      await jardim('conexaoAtualizar', {
        params,
        corpo: { credenciais: { codigoAcesso: 'outro-codigo-secreto-777' } },
      }),
      await jardim('conexaoTestar', { params }),
      await jardim('conexaoAtualizar', { params, corpo: { credenciais: { [API_KEY]: 'x' } } }),
      await jardim('auditoriaListar'),
    ];
    expect(respostas.slice(0, 3).map((r) => r.statusCode)).toEqual([200, 200, 200]);
    // O teste de um banco real não diz que deu certo antes da resposta.
    expect(respostas[2]!.json()).toMatchObject({ ok: false });
    expect(respostas[3]!.statusCode).toBe(400);

    const c = await conexaoNoBanco(criada.id);
    const outra = await criar('sicredi', SICREDI);
    const cifrada = (await conexaoNoBanco(outra.id)).credenciaisCifradas;
    expect(c.credenciaisCifradas).toMatch(/^v1\./);
    // O valor cifrado de uma conexão não abre em outra (AAD).
    expect(() => lerCredenciais(amb.config, { ...c, credenciaisCifradas: cifrada })).toThrow(
      'Cadastre a credencial de novo',
    );
    expect(lerCredenciais(amb.config, c).campos).toMatchObject({
      apiKey: API_KEY,
      codigoAcesso: 'outro-codigo-secreto-777',
    });

    // Um "dump" das tabelas, as respostas e os logs, sem nenhum valor secreto.
    const tabelas = await tudo(async (tx) => [
      await tx.select().from(conexoesBancarias),
      await tx.select().from(auditoria),
      await tx.select().from(jobs),
      await tx.select().from(eventosBancarios),
    ]);
    expect(JSON.stringify(tabelas[2])).toContain(criada.id);
    const visivel = [JSON.stringify(tabelas), ...respostas.map((r) => r.body), ...logs].join('\n');
    for (const segredo of [API_KEY, TOKEN, SICREDI.codigoAcesso, 'outro-codigo-secreto-777'])
      expect(visivel.includes(segredo)).toBe(false);
  });

  it('só o síndico, com reautenticação para mudar, e só no próprio condomínio', async () => {
    const { id } = await criar('simulado', { segredoWebhook: SEGREDO });
    const params = { id };
    const marta = await sessaoDe(amb, ID.marta, { doisFatores: true, reautenticado: true });
    expect((await jardim('conexoesListar', {}, marta)).statusCode).toBe(403);
    // O subsíndico passa pela guarda de listar e testar, mas não pelo módulo.
    await tudo((tx) =>
      tx
        .insert(schema.membros)
        .values({ condominioId: ID.jardim, usuarioId: ID.marta, papel: 'subsindico' }),
    );
    for (const nome of ['conexoesListar', 'conexaoTestar'] as const)
      expect((await jardim(nome, { params }, marta)).json().erro).toContain('Só o síndico');
    await tudo((tx) => tx.delete(schema.membros).where(eq(schema.membros.papel, 'subsindico')));

    const semReauth = await sessaoDe(amb, ID.carlos, { doisFatores: true });
    for (const nome of ['conexaoCriar', 'conexaoAtualizar', 'conexaoRemover'] as const)
      expect((await jardim(nome, { params, corpo: {} }, semReauth)).json().codigo).toBe(
        'reautenticar',
      );

    expect((await aurora('conexoesListar')).json().itens).toEqual([]);
    for (const nome of ['conexaoAtualizar', 'conexaoTestar', 'conexaoRemover'] as const)
      expect((await aurora(nome, { params, corpo: {} })).statusCode, nome).toBe(404);
    const contaAlheia = await jardim('conexaoCriar', {
      corpo: {
        contaFinanceiraId: CONTA_AURORA,
        provedor: 'simulado',
        credenciais: { segredoWebhook: SEGREDO },
      },
    });
    expect(contaAlheia.statusCode).toBe(400);
  });

  it('CondoConta continua recusada, e os campos são conferidos', async () => {
    const tentar = (provedor: string, credenciais: object, extra: object = {}) =>
      jardim('conexaoCriar', {
        corpo: { contaFinanceiraId: CONTA, provedor, credenciais, ...extra },
      });
    expect((await tentar('condoconta', {})).statusCode).toBe(409);
    expect((await tentar('sicredi', { ...SICREDI, apiKey: ' ' })).statusCode).toBe(400);
    expect((await tentar('sicredi', { ...SICREDI, tokenWebhook: 'curto' })).statusCode).toBe(400);
    const cnab = { agencia: '1234', conta: '56789', convenio: '4321', carteira: '9' };
    expect((await tentar('cnab240', cnab)).statusCode).toBe(400);
    expect((await tentar('cnab400', cnab, { bancoCnab: 'sicoob' })).statusCode).toBe(400);
    const contaErrada = await tentar('cnab240', { ...cnab, conta: '5x' }, { bancoCnab: 'sicoob' });
    expect(contaErrada.statusCode).toBe(400);
  });

  it('remover apaga a credencial, mas não com boleto ativo; trocar de conta também não', async () => {
    const { id } = await criar('sicredi', SICREDI);
    const params = { id };
    const c = await criarCobranca({ provedor: 'sicredi', conexaoId: id, nossoNumero: '77001' });
    expect((await jardim('conexaoRemover', { params })).statusCode).toBe(409);
    const mudar = (credenciais: object) =>
      jardim('conexaoAtualizar', { params, corpo: { credenciais } });
    expect((await mudar({ codigoBeneficiario: '99999' })).statusCode).toBe(409);
    expect((await mudar({ ambiente: 'homologacao' })).statusCode).toBe(409);
    expect((await mudar({ apiKey: 'chave-nova-do-sicredi' })).statusCode).toBe(200);
    await noJardim((tx) =>
      tx.update(cobrancas).set({ provedor: null }).where(eq(cobrancas.id, c.id)),
    );
    expect((await jardim('conexaoRemover', { params })).statusCode).toBe(204);
    expect(await conexaoNoBanco(id)).toMatchObject({
      status: 'desativada',
      credenciaisCifradas: '',
      certificadoCifrado: null,
      camposPreenchidos: [],
    });
    expect((await jardim('conexaoTestar', { params })).statusCode).toBe(404);
  });
});

describe('certificado', () => {
  const pem = gerarCertificado();

  it('enviado no corpo, vai direto para a cifra; chave de outro certificado é recusada', async () => {
    const { id, camposPreenchidos } = await criar('cora', { clientId: 'cliente', ...pem });
    expect(camposPreenchidos).toEqual(['clientId', 'certificado']);
    const c = await conexaoNoBanco(id);
    expect(JSON.stringify(c)).not.toContain('PRIVATE KEY');
    expect(lerCredenciais(amb.config, c).certificado).toMatchObject({ tipo: 'pem' });
    const trocada = await jardim('conexaoCriar', {
      corpo: {
        contaFinanceiraId: CONTA,
        provedor: 'cora',
        credenciais: { ...pem, chavePrivada: gerarCertificado().chavePrivada, clientId: 'x' },
      },
    });
    expect(trocada.statusCode).toBe(400);
    expect([trocada.body, ...logs].join('\n')).not.toContain('PRIVATE KEY');
  });

  it('enviado como arquivo, some do disco e do download depois de cifrado', async () => {
    const texto = `${pem.certificado}\n${pem.chavePrivada}`;
    const usar = (certificadoArquivoId: string) =>
      jardim('conexaoCriar', {
        corpo: {
          contaFinanceiraId: CONTA,
          provedor: 'cora',
          credenciais: { clientId: 'cliente' },
          certificadoArquivoId,
        },
      });
    const alheio = await gravar(texto, 'alheio.csv', ID.marta);
    expect((await usar(alheio.id)).statusCode).toBe(400);
    expect(existsSync(alheio.absoluto)).toBe(true);
    // Um arquivo comum nunca é apagado por engano.
    const planilha = await gravar('unidade;valor\n101;10', 'planilha.csv');
    expect((await usar(planilha.id)).statusCode).toBe(400);
    expect(existsSync(planilha.absoluto)).toBe(true);

    const enviado = await gravar(texto, 'certificado.csv');
    const r = await usar(enviado.id);
    expect(r.statusCode, r.body).toBe(200);
    expect(existsSync(enviado.absoluto)).toBe(false);
    const download = await jardim('arquivoBaixar', { params: { id: enviado.id } });
    expect(download.statusCode).toBe(404);
    const c = await conexaoNoBanco(r.json().id);
    expect(c.certificadoCifrado).toMatch(/^v1\./);
    expect(lerCredenciais(amb.config, c).certificado).toMatchObject({ tipo: 'pem' });
  });
});

/* ------------------------------------------------------------------- webhook */

describe('webhook', () => {
  const enviar = (
    provedor: string,
    contaId: string,
    corpo: string,
    headers: Record<string, string> = {},
    query: Record<string, string> = {},
  ) =>
    amb.app.inject({
      method: 'POST',
      url: `/api/webhooks/bancos/${provedor}/${contaId}`,
      headers: { 'content-type': 'application/json', ...headers },
      query,
      payload: corpo,
    });
  const assinar = (corpo: string, segredo = SEGREDO) => ({
    [CABECALHO_ASSINATURA_SIMULADO]: `sha256=${hmacSha256Hex(segredo, corpo)}`,
  });
  const pagamento = (nossoNumero: string, valorPagoCentavos: number, idEvento = nossoNumero) =>
    JSON.stringify({
      idEvento,
      tipo: 'paga',
      nossoNumero,
      valorPagoCentavos,
      data: '2026-11-20',
    });
  const eventosDe = (conexaoId: string) =>
    tudo((tx) =>
      tx.select().from(eventosBancarios).where(eq(eventosBancarios.conexaoId, conexaoId)),
    );
  /** O que o worker faz com cada job `banco.evento`. */
  const processar = async (conexaoId: string) => {
    const conexao = await conexaoNoBanco(conexaoId);
    const resultados = [];
    for (const e of await eventosDe(conexaoId))
      resultados.push(
        await noJardim((tx) =>
          processarEvento(tx, conexao, e.id, amb.relogio.agora(), amb.config.ambiente),
        ),
      );
    return resultados;
  };

  it('repetido, mesmo ao mesmo tempo, é guardado e baixado uma única vez', async () => {
    const { id } = await criar('simulado', { segredoWebhook: SEGREDO });
    const c = await criarCobranca({
      provedor: 'simulado',
      conexaoId: id,
      nossoNumero: '88001',
    });
    const corpo = pagamento('88001', 35_075);
    const r = await Promise.all([1, 2, 3].map(() => enviar('simulado', id, corpo, assinar(corpo))));
    expect(r.map((x) => [x.statusCode, x.body])).toEqual(Array(3).fill([200, '{"recebido":true}']));
    const [evento, ...outros] = await eventosDe(id);
    expect(outros).toHaveLength(0);
    const fila = await tudo((tx) =>
      tx
        .select()
        .from(jobs)
        .where(eq(jobs.chaveUnica, `banco.evento:${evento!.id}`)),
    );
    expect(fila).toHaveLength(1);
    expect(fila[0]).toMatchObject({ payload: { id: evento!.id }, condominioId: ID.jardim });
    // Nada muda antes da fila.
    expect((await lerCobranca(c.id)).status).toBe('registrada');

    expect(await processar(id)).toEqual(['baixada']);
    expect(await processar(id)).toEqual(['sem_efeito']);
    expect((await enviar('simulado', id, corpo, assinar(corpo))).statusCode).toBe(200);
    expect(await processar(id)).toEqual(['sem_efeito']);
    // Outro id para o mesmo pagamento também não baixa de novo.
    const outro = pagamento('88001', 35_075, 'outro-id');
    await enviar('simulado', id, outro, assinar(outro));
    expect((await processar(id)).filter((x) => x !== 'sem_efeito')).toEqual(['ja_baixada']);
    expect(await totalRecebido(c.id)).toBe(35_075);
    expect((await lerCobranca(c.id)).status).toBe('paga');
  });

  it('valor divergente e boleto desconhecido viram pendência, sem baixa', async () => {
    const { id } = await criar('simulado', { segredoWebhook: SEGREDO });
    const c = await criarCobranca({ provedor: 'simulado', conexaoId: id, nossoNumero: '88010' });
    for (const corpo of [pagamento('88010', 35_000), pagamento('99999', 100)])
      await enviar('simulado', id, corpo, assinar(corpo));
    expect((await processar(id)).sort()).toEqual(['pendencia', 'pendencia']);
    expect((await lerCobranca(c.id)).status).toBe('registrada');
    expect(await totalRecebido(c.id)).toBe(0);
    expect(await pendenciasDe(c.id)).toMatchObject([
      { tipo: 'valor_divergente', criticidade: 'critica', valorCentavos: 35_000 },
    ]);
  });

  it('importada sem provedor vira pista para conferir, nunca baixa automática', async () => {
    const { id } = await criar('simulado', { segredoWebhook: SEGREDO });
    const c = await criarCobranca({ nossoNumero: '88020' });
    const corpo = pagamento('88020', 35_075);
    await enviar('simulado', id, corpo, assinar(corpo));
    expect(await processar(id)).toEqual(['pendencia']);
    expect((await lerCobranca(c.id)).status).toBe('registrada');
    expect((await pendenciasDe(c.id))[0]!.descricao).toContain('importada');
  });

  it('estornar uma cobrança não altera outra, e o aviso repetido não refaz a baixa', async () => {
    const { id } = await criar('simulado', { segredoWebhook: SEGREDO });
    const a = await criarCobranca({ provedor: 'simulado', conexaoId: id, nossoNumero: '88030' });
    const b = await criarCobranca({ provedor: 'simulado', conexaoId: id, nossoNumero: '88031' });
    for (const corpo of [pagamento('88030', 35_075), pagamento('88031', 35_075)])
      await enviar('simulado', id, corpo, assinar(corpo));
    expect(await processar(id)).toEqual(['baixada', 'baixada']);
    const [l] = await tudo((tx) =>
      tx.select().from(lancamentos).where(eq(lancamentos.cobrancaId, a.id)),
    );
    const estorno = await jardim('lancamentoEstornar', {
      params: { id: l!.id },
      corpo: { justificativa: 'Pagamento devolvido pelo banco' },
    });
    expect(estorno.statusCode, estorno.body).toBe(200);
    const outro = pagamento('88030', 35_075, 'repetido-depois-do-estorno');
    await enviar('simulado', id, outro, assinar(outro));
    expect((await processar(id)).filter((x) => x !== 'sem_efeito')).toEqual(['pendencia']);
    expect(await totalRecebido(a.id)).toBe(0);
    expect((await lerCobranca(a.id)).status).toBe('registrada');
    expect((await lerCobranca(b.id)).status).toBe('paga');
    expect(await totalRecebido(b.id)).toBe(35_075);
  });

  it('inválido, de outra conta, de outro provedor ou de conexão removida não tem efeito', async () => {
    const { id } = await criar('simulado', { segredoWebhook: SEGREDO });
    const outra = await criar('simulado', { segredoWebhook: 'outro-segredo-do-webhook' });
    const removida = await criar('simulado', { segredoWebhook: SEGREDO });
    await jardim('conexaoRemover', { params: { id: removida.id } });
    const sicredi = await criar('sicredi', SICREDI);
    const antes = await tudo((tx) => tx.$count(eventosBancarios));
    const filaAntes = await tudo((tx) => tx.$count(jobs));
    const corpo = pagamento('88001', 1);
    const aviso = JSON.stringify({ nossoNumero: '1', movimento: 'LIQUIDACAO_PIX' });
    const respostas = [
      await enviar('simulado', id, corpo),
      await enviar('simulado', id, corpo, assinar(corpo, 'errado')),
      // A assinatura vale só para este corpo, byte a byte.
      await enviar('simulado', id, `${corpo} `, assinar(corpo)),
      await enviar('simulado', outra.id, corpo, assinar(corpo)),
      await enviar('simulado', removida.id, corpo, assinar(corpo)),
      await enviar('simulado', crypto.randomUUID(), corpo, assinar(corpo)),
      await enviar('pjbank', id, corpo, assinar(corpo)),
      await enviar('sicredi', sicredi.id, aviso, {}, { token: `${TOKEN}x` }),
      await enviar('sicredi', sicredi.id, aviso),
      await enviar('sicredi', sicredi.id, aviso, assinar(aviso)),
    ];
    expect(new Set(respostas.map((r) => `${r.statusCode} ${r.body}`)).size).toBe(1);
    expect(respostas[0]!.statusCode).toBe(401);
    expect(await tudo((tx) => tx.$count(eventosBancarios))).toBe(antes);
    expect(await tudo((tx) => tx.$count(jobs))).toBe(filaAntes);
  });

  it('sem assinatura do banco (D24), só guarda o aviso: a baixa espera a consulta', async () => {
    const { id } = await criar('sicredi', SICREDI);
    const c = await criarCobranca({ provedor: 'sicredi', conexaoId: id, nossoNumero: '88040' });
    const corpo = JSON.stringify({
      nossoNumero: '88040',
      movimento: 'LIQUIDACAO_PIX',
      valorLiquidacao: '350.75',
      dataEvento: '2026-11-20T10:00:00',
    });
    const porCabecalho = await enviar('sicredi', id, corpo, { 'x-kondify-token': TOKEN });
    const porUrl = await enviar('sicredi', id, corpo, {}, { token: TOKEN });
    expect([porCabecalho.statusCode, porUrl.statusCode]).toEqual([200, 200]);
    expect(await eventosDe(id)).toHaveLength(1);
    // Sem a confirmação da consulta, o valor do aviso não baixa nada.
    expect(await processar(id)).toEqual(['pendencia']);
    expect((await lerCobranca(c.id)).status).toBe('registrada');
    expect(await totalRecebido(c.id)).toBe(0);
  });

  it('Efí: aviso em formulário vale só com o token e vira aviso para a consulta', async () => {
    const { id } = await criar('efi', {
      clientId: 'cliente-efi-ficticio',
      clientSecret: 'segredo-efi-ficticio-123',
      tokenWebhook: TOKEN,
      ...gerarCertificado(),
    });
    const formulario = (corpo: string, query: Record<string, string> = {}) =>
      amb.app.inject({
        method: 'POST',
        url: `/api/webhooks/bancos/efi/${id}`,
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        query,
        payload: corpo,
      });
    const corpo = 'notification=aviso-ficticio-0001';
    const respostas = [
      await formulario(corpo, { token: TOKEN }),
      await formulario(corpo, { token: TOKEN }),
    ];
    expect(respostas.map((r) => [r.statusCode, r.body])).toEqual(
      Array(2).fill([200, '{"recebido":true}']),
    );
    const eventos = await eventosDe(id);
    expect(eventos).toHaveLength(1);
    // O worker lê o aviso pelo código e o confirma na Efí antes de qualquer baixa.
    expect(eventos[0]).toMatchObject({
      provedor: 'efi',
      payloadResumido: { tipo: 'aviso', codigo: 'aviso-ficticio-0001', exigeConfirmacao: true },
    });
    // Token errado ou ausente: a mesma resposta de qualquer webhook inválido, e nada é gravado.
    const outro = 'notification=aviso-ficticio-0002';
    const recusadas = [
      await formulario(outro, { token: `${TOKEN}x` }),
      await formulario(outro),
      await formulario(outro, { token: TOKEN.slice(0, 20) }),
    ];
    expect(new Set(recusadas.map((r) => `${r.statusCode} ${r.body}`)).size).toBe(1);
    expect(recusadas[0]!.statusCode).toBe(401);
    expect(await eventosDe(id)).toHaveLength(1);
  });

  it('formulário fora do webhook da Efí continua recusado com 415', async () => {
    const { id } = await criar('simulado', { segredoWebhook: SEGREDO });
    const antes = await tudo((tx) => tx.$count(eventosBancarios));
    const r = await amb.app.inject({
      method: 'POST',
      url: `/api/webhooks/bancos/simulado/${id}`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'notification=aviso-ficticio-0003',
    });
    expect(r.statusCode).toBe(415);
    expect(await tudo((tx) => tx.$count(eventosBancarios))).toBe(antes);
  });

  it('o mesmo id de evento em outro condomínio não ocupa o lugar do primeiro', async () => {
    const primeira = await criar('simulado', { segredoWebhook: SEGREDO });
    const r = await aurora('conexaoCriar', {
      corpo: {
        contaFinanceiraId: CONTA_AURORA,
        provedor: 'simulado',
        credenciais: { segredoWebhook: SEGREDO },
      },
    });
    const c = await criarCobranca({
      provedor: 'simulado',
      conexaoId: primeira.id,
      nossoNumero: '88050',
    });
    const corpo = pagamento('88050', 35_075, 'id-disputado');
    // O Aurora manda primeiro, com o mesmo id e o número do boleto do Jardim.
    for (const conexao of [r.json().id, primeira.id])
      expect((await enviar('simulado', conexao, corpo, assinar(corpo))).statusCode).toBe(200);
    const doAurora = await conexaoNoBanco(r.json().id);
    const [e] = await eventosDe(doAurora.id);
    const resultado = await comCondominio(
      amb.banco.db,
      { condominioId: ID.aurora, usuarioId: null },
      (tx) => processarEvento(tx, doAurora, e!.id, amb.relogio.agora(), 'test'),
    );
    expect(resultado).toBe('pendencia');
    expect((await lerCobranca(c.id)).status).toBe('registrada');
    expect(await processar(primeira.id)).toEqual(['baixada']);
  });
});

/* ---------------------------------------------------------------------- CNAB */

describe('retorno CNAB', () => {
  const fixture = (nome: string) =>
    readFileSync(
      fileURLToPath(new URL(`../../../packages/bancos/fixtures/${nome}`, import.meta.url)),
      'latin1',
    );
  const CNAB = { agencia: '1234', conta: '56789', convenio: '4321', carteira: '9' };
  const enviar = (conexaoId: string, arquivoId: string) =>
    jardim('retornoEnviar', { corpo: { conexaoId, arquivoId } });

  it('240: baixa as cobranças certas uma única vez; repetido não tem efeito', async () => {
    amb.relogio.definir('2026-12-11T12:00:00-03:00');
    carlos = await sessaoDe(amb, ID.carlos, { doisFatores: true, reautenticado: true });
    beatriz = await sessaoDe(amb, ID.beatriz, { doisFatores: true, reautenticado: true });
    const { id } = await criar('cnab240', CNAB, { bancoCnab: 'sicoob' });
    const boleto = (nossoNumero: string, extra: object = {}) =>
      criarCobranca({
        provedor: 'cnab240',
        conexaoId: id,
        nossoNumero,
        status: 'emitida',
        vencimento: '2026-12-10',
        erroRegistro: 'x',
        ...extra,
      });
    const paga = await boleto('1001', { valorCentavos: 35_777 });
    const confirmada = await boleto('1002', { valorCentavos: 41_000 });
    const divergente = await boleto('1003', { valorCentavos: 99_999 });
    const cancelada = await boleto('1004', { status: 'registrada' });
    const deOutraConexao = await criarCobranca({ provedor: 'cnab400', nossoNumero: '1001' });

    // Quem recebe o aviso de pagamento: o responsável financeiro da unidade.
    await tudo((tx) =>
      tx
        .update(schema.unidades)
        .set({ responsavelFinanceiroId: ID.julia })
        .where(eq(schema.unidades.id, unidadeId(0, '101'))),
    );
    const texto = fixture('cnab240/retorno-sicoob.ret');
    const arquivo = await gravar(texto, 'RETORNO.RET.csv');
    const [x, y] = await Promise.all([enviar(id, arquivo.id), enviar(id, arquivo.id)]);
    expect([x!.statusCode, y!.statusCode].sort(), x!.body + y!.body).toEqual([200, 409]);
    const resultado = [x!, y!].find((r) => r.statusCode === 200)!.json();
    expect(resultado).toMatchObject({
      nomeArquivo: 'RETORNO.RET',
      eventos: 4,
      baixas: 1,
      pendencias: 1,
    });
    expect(await lerCobranca(paga.id)).toMatchObject({ status: 'paga', pagoEm: '2026-12-08' });
    // O morador é avisado da baixa (mesma chave da baixa manual e da do worker).
    const avisos = await tudo((tx) =>
      tx.select().from(jobs).where(like(jobs.chaveUnica, 'cobranca-paga:%')),
    );
    expect(avisos.map((j) => j.chaveUnica)).toEqual([`cobranca-paga:${paga.id}:${ID.julia}`]);
    expect(JSON.stringify(avisos[0]!.payload)).toContain('R$ 357,77');
    expect(await lerCobranca(confirmada.id)).toMatchObject({
      status: 'registrada',
      erroRegistro: null,
    });
    expect((await lerCobranca(divergente.id)).status).toBe('emitida');
    expect(await pendenciasDe(divergente.id)).toHaveLength(1);
    expect(await lerCobranca(cancelada.id)).toMatchObject({
      status: 'emitida',
      provedor: null,
      nossoNumero: '1004',
    });
    expect((await lerCobranca(deOutraConexao.id)).status).toBe('registrada');

    // O mesmo arquivo enviado de novo, e as mesmas linhas num arquivo com outro hash.
    expect((await enviar(id, (await gravar(texto, 'copia.csv')).id)).statusCode).toBe(409);
    const outroHash = await enviar(id, (await gravar(`${texto}\r\n`, 'outro.csv')).id);
    expect(outroHash.json()).toMatchObject({ eventos: 0, baixas: 0, pendencias: 0 });
    expect(await totalRecebido(paga.id)).toBe(35_777);
    expect(await pendenciasDe(divergente.id)).toHaveLength(1);
    expect((await jardim('retornosListar')).json().itens).toHaveLength(2);
    expect((await aurora('retornosListar')).json().itens).toEqual([]);
  });

  it('recusa arquivo de outro CNPJ, banco, condomínio ou conexão, sem nenhum efeito', async () => {
    const { id } = await criar('cnab400', CNAB, { bancoCnab: 'itau' });
    const c = await criarCobranca({ provedor: 'cnab400', conexaoId: id, nossoNumero: '3001' });
    const texto = fixture('cnab400/retorno-itau.ret');
    const outroCnpj = texto.replaceAll('12345678000195', '98765432000198');
    const antes = await tudo((tx) => tx.$count(eventosBancarios));
    for (const conteudo of [outroCnpj, fixture('cnab400/retorno-bradesco.ret'), 'lixo'])
      expect((await enviar(id, (await gravar(conteudo, 'r.csv')).id)).statusCode).toBe(400);
    const bom = await gravar(texto, 'r.csv');
    const { id: simulado } = await criar('simulado', { segredoWebhook: SEGREDO });
    expect((await enviar(simulado, bom.id)).statusCode).toBe(400);
    const alheio = await aurora('retornoEnviar', { corpo: { conexaoId: id, arquivoId: bom.id } });
    expect(alheio.statusCode).toBe(400);
    expect(await tudo((tx) => tx.$count(eventosBancarios))).toBe(antes);
    expect((await lerCobranca(c.id)).status).toBe('registrada');

    expect((await enviar(id, bom.id)).json()).toMatchObject({ eventos: 3 });
    const retornos = await tudo((tx) =>
      tx.select().from(retornosCnab).where(eq(retornosCnab.conexaoId, id)),
    );
    expect(retornos).toHaveLength(1);
  });

  it('pedir a remessa põe um só job do worker na fila, só para CNAB deste condomínio', async () => {
    const pedir = (conexaoId: string, quem = jardim) =>
      quem('remessaCriar', { corpo: { conexaoId } });
    expect((await pedir(crypto.randomUUID())).statusCode).toBe(400);
    const { id } = await criar('cnab400', CNAB, { bancoCnab: 'itau' });
    // A conexão de outro condomínio não aparece (RLS): mesma resposta de inexistente.
    expect((await pedir(id, aurora)).statusCode).toBe(400);
    const rs = await Promise.all([pedir(id), pedir(id)]);
    expect(rs.map((r) => r.statusCode)).toEqual([200, 200]);
    expect(rs[0]!.json()).toEqual({ conexaoId: id, agendada: true });
    const fila = await tudo((tx) =>
      tx
        .select()
        .from(jobs)
        .where(eq(jobs.chaveUnica, `banco.remessa:${id}`)),
    );
    expect(fila).toHaveLength(1);
    expect(fila[0]).toMatchObject({ condominioId: ID.jardim, payload: { id }, status: 'pendente' });
    // O arquivo tem CPF: a API não o gera, nem o devolve.
    expect(rs[0]!.body).not.toMatch(/cpf/i);
  });
});

/* ----------------------------------------------------------- troca de boleto */

describe('troca de boleto num banco real', () => {
  const marcasDe = (cobrancaId: string) =>
    tudo((tx) =>
      tx
        .select()
        .from(eventosBancarios)
        .where(like(eventosBancarios.idEvento, `cancelar:${cobrancaId}:%`)),
    );
  const jobDe = async (tipo: string, id: string) =>
    (
      await tudo((tx) =>
        tx
          .select()
          .from(jobs)
          .where(eq(jobs.chaveUnica, `${tipo}:${id}`)),
      )
    )[0];

  it('a nova só é registrada depois que o banco confirma o cancelamento, mesmo trocando outra vez', async () => {
    const { id } = await criar('pjbank', { credencial: 'c', chave: 'chave-secreta' });
    await noJardim(async (tx) => {
      await tx
        .update(conexoesBancarias)
        .set({ status: 'pendente' })
        .where(eq(conexoesBancarias.status, 'ativa'));
      await tx
        .update(conexoesBancarias)
        .set({ status: 'ativa' })
        .where(eq(conexoesBancarias.id, id));
    });
    const mudar = (alvo: string, novoVencimento: string) =>
      jardim('cobrancaVencimento', {
        params: { id: alvo },
        corpo: { novoVencimento, motivo: 'teste' },
      });
    const antiga = await criarCobranca({
      provedor: 'pjbank',
      conexaoId: id,
      nossoNumero: '99001',
      vencimento: '2026-12-20',
    });
    const r1 = await mudar(antiga.id, '2026-12-21');
    expect(r1.statusCode, r1.body).toBe(200);
    const meio = r1.json() as { id: string };
    expect(meio).toMatchObject({ status: 'emitida', valorCentavos: 35_075, nossoNumero: null });
    expect(meio.id).not.toBe(antiga.id);
    expect((await lerCobranca(antiga.id)).status).toBe('cancelada');
    expect(await jobDe('banco.cancelar', antiga.id)).toBeDefined();
    expect(await jobDe('banco.registrar', meio.id)).toBeUndefined();
    expect((await lerCobranca(meio.id)).erroRegistro).toContain('cancelamento');

    // A do meio nunca teve boleto, mas a seguinte herda a espera pelo primeiro.
    const r2 = await jardim('cobrancaCancelar', {
      params: { id: meio.id },
      corpo: { motivo: 'teste' },
    });
    expect(r2.statusCode, r2.body).toBe(200);
    const outra = await criarCobranca({
      status: 'emitida',
      vencimento: '2026-12-22',
    });
    const { cancelarNoBanco, registrarNoBanco } = await import(
      '../src/servicos/financeiroBanco.js'
    );
    await noJardim(async (tx) => {
      const agora = amb.relogio.agora();
      const [c] = await tx.select().from(cobrancas).where(eq(cobrancas.id, meio.id));
      await cancelarNoBanco(tx, [c!], [outra], agora);
      await registrarNoBanco(tx, [outra], { id, provedor: 'pjbank' }, agora, 'test');
      expect(await bloqueadas(tx, [outra.id])).toEqual([outra.id]);
    });
    expect(await jobDe('banco.registrar', outra.id)).toBeUndefined();
    expect(await marcasDe(antiga.id)).toHaveLength(1);

    // O banco confirmou: o boleto antigo é encerrado e a espera acaba.
    await noJardim(async (tx) => {
      const [c] = await tx.select().from(cobrancas).where(eq(cobrancas.id, antiga.id));
      await encerrarBoleto(tx, c!, 'Boleto cancelado no banco.', amb.relogio.agora(), 'test');
    });
    expect(await jobDe('banco.registrar', outra.id)).toMatchObject({
      status: 'pendente',
      payload: { id: outra.id },
    });
    expect(await jobDe('banco.registrar', meio.id)).toBeUndefined();
    expect((await marcasDe(antiga.id))[0]!.processadoEm).not.toBeNull();
  });

  it('sem confirmação, importada e cancelada: cada uma com a própria regra', async () => {
    const { id } = await criar('pjbank', { credencial: 'c', chave: 'chave-secreta' });
    const cancelar = (alvo: string) =>
      jardim('cobrancaCancelar', { params: { id: alvo }, corpo: { motivo: 'teste' } });
    const incerta = await criarCobranca({
      status: 'emitida',
      provedor: 'pjbank',
      conexaoId: id,
    });
    expect((await cancelar(incerta.id)).json().erro).toContain('ainda não foi confirmado');
    const importada = await criarCobranca({ nossoNumero: '99100' });
    expect((await cancelar(importada.id)).json().erro).toContain('fora do Kondify');
    expect((await lerCobranca(importada.id)).status).toBe('registrada');

    const ativa = await criarCobranca({
      provedor: 'pjbank',
      conexaoId: id,
      nossoNumero: '99101',
    });
    expect((await cancelar(ativa.id)).statusCode).toBe(200);
    // O provedor só sai quando o banco confirmar, e até lá a conexão não pode ser removida.
    expect(await lerCobranca(ativa.id)).toMatchObject({
      status: 'cancelada',
      provedor: 'pjbank',
    });
    expect((await jardim('conexaoRemover', { params: { id } })).statusCode).toBe(409);
  });
});
