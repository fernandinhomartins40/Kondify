/** Importação da administradora (PRD §6.3): leitura segura de CSV/XLSX, regras e tudo ou nada. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comPlataforma, schema } from '@kondify/db';
import type { NomeRota } from '@kondify/shared/api';
import { configTeste } from '../src/app.js';
import { TIPOS_ARQUIVO, detectarTipo, gravarArquivo, sha256 } from '../src/servicos/arquivos.js';
import { lerCsv, lerPlanilha, lerXlsx } from '../src/servicos/condominioPlanilha.js';
import { ID, ativarTotp, criarAmbiente, sessaoDe, type Ambiente, type Chamada } from './ajuda.js';

/* ---------------------------------------------------------- XLSX de teste */

function zip(partes: Record<string, string | Buffer>): Buffer {
  const locais: Buffer[] = [];
  const centrais: Buffer[] = [];
  let posicao = 0;
  for (const [nome, conteudo] of Object.entries(partes)) {
    const n = Buffer.from(nome);
    const dados = deflateRawSync(conteudo);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(dados.length, 18);
    // Tamanho descompactado mentiroso de propósito (1 byte): o leitor não pode confiar nele.
    local.writeUInt32LE(1, 22);
    local.writeUInt16LE(n.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(dados.length, 20);
    central.writeUInt32LE(1, 24);
    central.writeUInt16LE(n.length, 28);
    central.writeUInt32LE(posicao, 42);
    locais.push(local, n, dados);
    centrais.push(central, n);
    posicao += local.length + n.length + dados.length;
  }
  const diretorio = Buffer.concat(centrais);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0);
  fim.writeUInt16LE(Object.keys(partes).length, 8);
  fim.writeUInt16LE(Object.keys(partes).length, 10);
  fim.writeUInt32LE(diretorio.length, 12);
  fim.writeUInt32LE(posicao, 16);
  return Buffer.concat([...locais, diretorio, fim]);
}

const BASE = {
  '[Content_Types].xml': '<Types/>',
  'xl/workbook.xml':
    '<x:workbook xmlns:x="m" xmlns:r="r"><x:sheets><x:sheet name="Um" r:id="rId7"/><x:sheet name="Dois" r:id="rId8"/></x:sheets></x:workbook>',
  'xl/_rels/workbook.xml.rels':
    '<Relationships><Relationship Id="rId8" Target="worksheets/outra.xml"/><Relationship Id="rId7" Target="worksheets/sheet1.xml"/></Relationships>',
};
const aba = (linhas: string) => `<worksheet><sheetData>${linhas}</sheetData></worksheet>`;
const xlsx = (linhas: string, extra: Record<string, string | Buffer> = {}) =>
  zip({ ...BASE, 'xl/worksheets/sheet1.xml': aba(linhas), ...extra });

describe('leitura de planilhas', () => {
  it('CSV: BOM, separador, aspas com quebra de linha, Latin-1 e número da linha original', () => {
    const texto = '\uFEFFnome;obs\r\n"Silva; ""Zé""";"a\nb"\r\n;\r\nJoão;x';
    expect(lerCsv(Buffer.from(texto))).toEqual([
      { numero: 1, celulas: ['nome', 'obs'] },
      { numero: 2, celulas: ['Silva; "Zé"', 'a\nb'] },
      { numero: 5, celulas: ['João', 'x'] },
    ]);
    expect(lerCsv(Buffer.from('nome,x\nJoão,1', 'latin1'))[1]!.celulas).toEqual(['João', '1']);
    expect(() => lerCsv(Buffer.from('nome\n"aberta'))).toThrow('aspas abertas');
  });

  it('XLSX: primeira aba, textos compartilhados, números sem erro de float e células puladas', () => {
    const b = xlsx(
      `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>valor</t></is></c></row>
       <row r="4"><c r="A4" t="s"><v>1</v></c><c r="C4"><v>0.30000000000000004</v></c></row>
       <row r="5"><c r="A5" t="str"><f>A1</f><v>x &amp; y</v></c><c r="C5"><v>1.5E3</v></c></row>`,
      {
        'xl/sharedStrings.xml':
          '<sst><si><t>nome</t></si><si><r><t>Jo</t></r><r><t>ão</t></r><rPh><t>fon</t></rPh></si></sst>',
      },
    );
    expect(detectarTipo(b, 'x.xlsx')).toBe(TIPOS_ARQUIVO.xlsx);
    expect(lerXlsx(b)).toEqual([
      { numero: 1, celulas: ['nome', '', 'valor'] },
      { numero: 4, celulas: ['João', '', '0,3'] },
      { numero: 5, celulas: ['x & y', '', '1500'] },
    ]);
  });

  it('recusa zip bomb pelo tamanho real, mesmo com o tamanho declarado falso', () => {
    const bomba = xlsx('', { 'xl/sharedStrings.xml': Buffer.alloc(60 * 1024 * 1024, 0x20) });
    expect(bomba.length).toBeLessThan(200_000);
    expect(() => lerXlsx(bomba)).toThrow('grande demais');
  });

  it('não expande entidades e recusa ZIP e XML corrompidos', () => {
    const xxe = xlsx('<row r="1"><c r="A1" t="inlineStr"><is><t>&segredo;</t></is></c></row>');
    expect(lerXlsx(xxe)[0]!.celulas).toEqual(['&segredo;']);
    expect(() => lerXlsx(xxe.subarray(0, 200))).toThrow('Não foi possível ler');
    expect(() => lerXlsx(zip({ ...BASE }))).toThrow('Não foi possível ler');
    expect(() => lerXlsx(xlsx('<row r="1"><c'))).toThrow('Não foi possível ler');
    const fim = Buffer.alloc(22);
    fim.writeUInt32LE(0x06054b50, 0);
    fim.writeUInt16LE(60_000, 10);
    fim.writeUInt32LE(0xfffffff0, 16);
    expect(() => lerXlsx(fim)).toThrow('Não foi possível ler');
  });

  it('limita a 20 mil linhas (sem contar o cabeçalho) e a 5 MB', () => {
    const csv = (n: number) => Buffer.from(`nome\n${'x\n'.repeat(n)}`);
    expect(lerCsv(csv(20_000))).toHaveLength(20_001);
    expect(() => lerCsv(csv(20_001))).toThrow('20 mil linhas');
    const grande = Buffer.alloc(5 * 1024 * 1024 + 1, 0x61);
    expect(() => lerPlanilha(grande, 'text/csv')).toThrow('5 MB');
    expect(() => lerPlanilha(Buffer.from('x'), 'application/pdf')).toThrow('XLSX ou CSV');
  });
});

/* ------------------------------------------------------------------ rotas */

describe('importação', () => {
  let amb: Ambiente;
  let dir: string;
  let carlos: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'kondify-importacao-'));
    amb = await criarAmbiente({ rateLimit: false, config: configTeste({ arquivosDir: dir }) });
    await ativarTotp(amb, ID.carlos);
    carlos = await sessaoDe(amb, ID.carlos, { doisFatores: true });
  });
  afterAll(async () => {
    await amb.fechar();
    await rm(dir, { recursive: true, force: true });
  });

  const jardim = (nome: NomeRota, c: Chamada = {}) =>
    amb.chamar(nome, { cookie: carlos, condominio: ID.jardim, ...c });
  const db = <T>(fn: Parameters<typeof comPlataforma<T>>[1]) => comPlataforma(amb.banco.db, fn);

  async function enviar(
    conteudo: string | Buffer,
    condominioId = ID.jardim,
  ): Promise<{ id: string; caminho: string }> {
    const b = Buffer.from(conteudo as string);
    const tipo = detectarTipo(b, 'planilha.csv')!;
    const caminho = await gravarArquivo(dir, condominioId, b, tipo);
    const [a] = await db((tx) =>
      tx
        .insert(schema.arquivos)
        .values({
          condominioId,
          nomeOriginal: 'planilha',
          caminho,
          tipoMime: tipo.mime,
          tamanho: b.length,
          sha256: sha256(b),
        })
        .returning(),
    );
    return { id: a!.id, caminho };
  }
  const prever = async (tipo: string, conteudo: string | Buffer) =>
    jardim('importacaoPreview', {
      corpo: { tipo, arquivoId: (await enviar(conteudo)).id },
    });
  const confirmar = (id: string) => jardim('importacaoConfirmar', { params: { id } });
  const contar = async () => {
    const tabelas = ['blocos', 'unidades', 'convites', 'cobrancas', 'lancamentos'] as const;
    return db(async (tx) => {
      const totais: number[] = [];
      for (const t of tabelas) totais.push((await tx.select().from(schema[t] as never)).length);
      return totais;
    });
  };

  it('baixa o modelo com as colunas de cada tipo, sem criar um arquivo por download', async () => {
    const baixar = () => jardim('importacaoModelo', { params: { tipo: 'saldos_iniciais' } });
    const r = await baixar();
    expect(r.statusCode, r.body).toBe(200);
    expect(r.headers['content-disposition']).toContain('modelo-saldos_iniciais.csv');
    expect(r.body).toContain('conta;tipo;data;saldo');
    expect((await baixar()).body).toBe(r.body);
  });

  it('aponta todos os erros por linha e não grava nada, nem ao confirmar', async () => {
    const antes = await contar();
    const r = await prever(
      'unidades_moradores',
      [
        'Bloco;Número;Tipo;Fração ideal;Nome;E-mail;Perfil;Ignorada',
        'Bloco C;301;apartamento;0,01;;;;',
        'Bloco A;101;apartamento;0,01;;;;',
        'Bloco C;302;castelo;1,5;;;;',
        'Bloco C;303;casa;0,01;Ana;;;',
      ].join('\n'),
    );
    // "E-mail" vira "e_mail", que não é coluna do modelo.
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ totalLinhas: 4, linhasValidas: 1 });
    const campos = r.json().erros.map((e: { linha: number; campo: string }) => [e.linha, e.campo]);
    expect(campos).toEqual([
      [3, 'numero'],
      [4, 'tipo'],
      [4, 'fracao_ideal'],
      [5, 'email'],
      [5, 'perfil'],
    ]);
    const c = await confirmar(r.json().id);
    expect(c.statusCode).toBe(409);
    expect(await contar()).toEqual(antes);
  });

  it('importa unidades e moradores: os convites ficam prontos, sem envio; repetir é recusado', async () => {
    const csv = [
      'bloco;numero;tipo;fracao_ideal;area_m2;nome;email;perfil',
      'Torre Nova;1;apartamento;0,000001;50,5;Ana;ana@kondify.test;Proprietário',
      'torre nova;1;apartamento;0.000001;50,5;Bia;BIA@kondify.test;inquilino',
      ';Loja 1;loja;0;;;;',
    ].join('\r\n');
    const [p1, p2] = [
      await prever('unidades_moradores', csv),
      await prever('unidades_moradores', csv),
    ];
    expect(p1.json()).toMatchObject({ totalLinhas: 3, linhasValidas: 3, erros: [] });
    const enviados = amb.mailer.enviados.length;
    const [a, b] = await Promise.all([confirmar(p1.json().id), confirmar(p1.json().id)]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 409]);
    const ok = a.statusCode === 200 ? a : b;
    expect(ok.json().gravados).toEqual({ blocos: 1, unidades: 2, convites: 2 });
    // A outra pré-visualização era válida, mas o banco mudou: tudo é conferido de novo.
    expect((await confirmar(p2.json().id)).statusCode).toBe(409);

    await amb.app.deps.aguardarTarefas();
    expect(amb.mailer.enviados).toHaveLength(enviados);
    const convites = (await jardim('convitesListar')).json().itens as Record<string, string>[];
    const bia = convites.find((c) => c.email === 'bia@kondify.test')!;
    expect(bia.status).toBe('expirado');
    const envio = await jardim('conviteReenviar', { params: { id: bia.id! } });
    expect(envio.json()).toMatchObject({ status: 'pendente', papel: 'morador' });
  });

  it('lê XLSX com datas e valores numéricos; cobrança com nosso número não é registrada de novo', async () => {
    const t = (texto: string) => `<c t="inlineStr"><is><t>${texto}</t></is></c>`;
    const n = (valor: string) => `<c><v>${valor}</v></c>`;
    const linha = (...c: string[]) => `<row>${c.join('')}</row>`;
    const colunas = ['bloco', 'numero', 'competencia', 'valor', 'vencimento', 'nosso_numero'];
    // 46366 = 10/12/2026; 46357 = 01/12/2026 (o Excel converte "12/2026" em data).
    const r = await prever(
      'cobrancas_abertas',
      xlsx(
        linha(...colunas.map(t)) +
          linha(t('Bloco A'), n('101'), n('46357'), n('1234.5600000000001'), n('46366'), n('987')) +
          linha(t('Bloco A'), n('102'), t('12/2026'), t('1.000,00'), t('10/12/2026')),
      ),
    );
    expect(r.json().erros, r.body).toEqual([]);
    expect((await confirmar(r.json().id)).json().gravados).toEqual({ cobrancas: 2 });
    const novas = await db((tx) =>
      tx
        .select()
        .from(schema.cobrancas)
        .where(
          and(
            eq(schema.cobrancas.condominioId, ID.jardim),
            eq(schema.cobrancas.competencia, '2026-12'),
          ),
        )
        .orderBy(schema.cobrancas.valorCentavos),
    );
    expect(novas).toMatchObject([
      { valorCentavos: 100_000, status: 'emitida', nossoNumero: null, vencimento: '2026-12-10' },
      { valorCentavos: 123_456, status: 'registrada', nossoNumero: '987' },
    ]);
  });

  it('inadimplência exige atraso, unidade existente e cobrança ainda não importada', async () => {
    const csv = (linhas: string[]) =>
      ['bloco;numero;competencia;valor;vencimento', ...linhas].join('\n');
    const boa = 'Bloco B;201;09/2026;R$ 500,00;10/09/2026';
    const ruim = await prever(
      'inadimplencia',
      csv([boa, boa, 'Bloco B;999;09/2026;1,00;10/09/2026', 'Bloco B;201;11/2026;0;20/11/2026']),
    );
    expect(
      ruim.json().erros.map((e: { linha: number; campo: string | null }) => [e.linha, e.campo]),
    ).toEqual([
      [3, null],
      [4, 'numero'],
      [5, 'valor'],
    ]);
    const futura = await prever('inadimplencia', csv(['Bloco B;201;11/2026;5;20/11/2026']));
    expect(futura.json().erros[0].campo).toBe('vencimento');
    const r = await prever('inadimplencia', csv([boa]));
    expect((await confirmar(r.json().id)).statusCode).toBe(200);
    expect((await prever('inadimplencia', csv([boa]))).json().erros).toHaveLength(1);
  });

  it('saldo inicial vira lançamento de receita ou despesa, uma vez por conta', async () => {
    const csv = [
      'conta;tipo;data;saldo',
      'Poupança;Bancária;01/11/2026;1.500,25',
      'Caixa;caixa;01/11/2026;-20,00',
      'Fundo de obras;Fundo especial;01/11/2026;0',
    ].join('\n');
    const r = await prever('saldos_iniciais', csv);
    expect(r.json().erros, r.body).toEqual([]);
    const c = await confirmar(r.json().id);
    expect(c.json().gravados, c.body).toEqual({ contas: 3, lancamentos: 2 });
    const { saldos } = (await jardim('painelGestao')).json();
    expect(saldos).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ nome: 'Poupança', saldoCentavos: 150_025 }),
        expect.objectContaining({ nome: 'Caixa', saldoCentavos: -2_000 }),
        expect.objectContaining({ nome: 'Fundo de obras', saldoCentavos: 0 }),
      ]),
    );
    const campos = async (linha: string) =>
      (await prever('saldos_iniciais', `conta;tipo;data;saldo\n${linha}`))
        .json()
        .erros.map((e: { campo: string }) => e.campo);
    expect(await campos('poupança;bancaria;01/11/2026;1')).toEqual(['conta']);
    expect(await campos('Nova;caixa;21/11/2026;1')).toEqual(['data']);
    await db((tx) =>
      tx
        .insert(schema.competencias)
        .values({ condominioId: ID.jardim, mes: '2026-08', status: 'fechada' }),
    );
    expect(await campos('Nova;caixa;01/08/2026;1')).toEqual(['data']);
  });

  it('plano de contas liga a conta superior em qualquer ordem; fornecedor repetido é recusado', async () => {
    const plano = await prever(
      'plano_contas',
      'codigo;nome;natureza\n3.1.1;Neta;despesa\n3.1;Filha;despesa\n3;Nova;despesa',
    );
    expect(plano.json().erros, plano.body).toEqual([]);
    expect((await confirmar(plano.json().id)).json().gravados).toEqual({ contas: 3 });
    const ruim = await prever(
      'plano_contas',
      'codigo;nome;natureza\n1.1;Repetida;receita\n9.1;Órfã;receita\n3.2;Outra;receita',
    );
    expect(ruim.json().erros.map((e: { campo: string }) => e.campo)).toEqual([
      'codigo',
      'codigo',
      'natureza',
    ]);

    const fornecedor = 'nome;documento\nLimpeza;11.222.333/0001-81\nNova;11.444.777/0001-61';
    const f = await prever('fornecedores', fornecedor);
    expect(f.json()).toMatchObject({ linhasValidas: 1, erros: [{ linha: 2, campo: 'documento' }] });
  });

  it('recusa cabeçalho incompleto, arquivo alheio ou alterado e importação de outro condomínio', async () => {
    const sem = await prever('fornecedores', 'nome\nLimpeza');
    expect(sem.statusCode).toBe(415);
    expect(sem.json().erro).toContain('documento');

    const csv = 'nome;documento\nNova;11.444.777/0001-61';
    const alheio = await enviar(csv, ID.aurora);
    const r = await jardim('importacaoPreview', {
      corpo: { tipo: 'fornecedores', arquivoId: alheio.id },
    });
    expect(r.statusCode).toBe(400);

    const meu = await enviar(csv);
    const previa = await jardim('importacaoPreview', {
      corpo: { tipo: 'fornecedores', arquivoId: meu.id },
    });
    await ativarTotp(amb, ID.beatriz);
    const beatriz = await sessaoDe(amb, ID.beatriz, { doisFatores: true });
    const outro = await amb.chamar('importacaoConfirmar', {
      cookie: beatriz,
      condominio: ID.aurora,
      params: { id: previa.json().id },
    });
    expect(outro.statusCode).toBe(404);
    await writeFile(join(dir, meu.caminho), 'nome;documento\nTrocado;11.444.777/0001-61');
    expect((await confirmar(previa.json().id)).statusCode).toBe(415);
  });
});
