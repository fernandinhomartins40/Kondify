/**
 * Contas a pagar, conciliação OFX, orçamento, fechamento, prestação de contas e exportação
 * (PRD §7.6, §7.8, §7.11 e §19), com o ciclo completo no banco simulado.
 */
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { criarProvedorSimulado } from '@kondify/bancos';
import { comPlataforma, schema } from '@kondify/db';
import { idFixo } from '@kondify/db/seed';
import { hashCpf } from '../src/servicos/cripto.js';
import { baixarCobranca } from '../src/servicos/financeiroCobrancas.js';
import { lerExtrato } from '../src/servicos/financeiroConciliacao.js';
import { celulaCsv, valorCsv } from '../src/servicos/financeiroExportacao.js';
import { gerarPdf } from '../src/servicos/financeiroPdf.js';
import { ID, avisosNaFila } from './ajuda.js';
import { CONTA, criarFinanceiro, type Financeiro } from './financeiro-ajuda.js';

const LIMPEZA = idFixo('plano:jardim:2.8');
const FORNECEDOR = idFixo('fornecedor:jardim:limpeza');
const CPF = '52998224725';

let f: Financeiro;
beforeAll(async () => {
  f = await criarFinanceiro();
  // Rafael também é conselheiro, e Marta tem um segundo vínculo de conselheira.
  await f.noJardim((tx) =>
    tx.insert(schema.membros).values([
      { condominioId: ID.jardim, usuarioId: ID.rafael, papel: 'conselheiro' },
      {
        condominioId: ID.jardim,
        usuarioId: ID.marta,
        papel: 'conselheiro',
        unidadeId: idFixo('unidade:jardim:0:102'),
      },
    ]),
  );
});
afterAll(async () => {
  await f.amb.fechar();
});

type Nome = 'carlos' | 'marta' | 'rafael';

async function enviar(nome: string, conteudo: string | Buffer): Promise<string> {
  const limite = 'limite-do-teste';
  const r = await f.amb.app.inject({
    method: 'POST',
    url: '/api/arquivos',
    headers: {
      cookie: f.cookie('carlos'),
      'x-condominio': ID.jardim,
      'x-requested-with': 'kondify',
      'content-type': `multipart/form-data; boundary=${limite}`,
    },
    payload: Buffer.concat([
      Buffer.from(
        `--${limite}\r\ncontent-disposition: form-data; name="arquivo"; filename="${nome}"\r\ncontent-type: text/plain\r\n\r\n`,
      ),
      Buffer.from(conteudo),
      Buffer.from(`\r\n--${limite}--\r\n`),
    ]),
  });
  expect(r.statusCode, r.body).toBe(200);
  return r.json().id as string;
}

const ofx = (...transacoes: [fitid: string, dia: string, valor: string][]) =>
  `OFXHEADER:100\r\n\r\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>BRL
<BANKACCTFROM><BANKID>999<ACCTID>12345-6</BANKACCTFROM>
<BANKTRANLIST><DTSTART>20261101<DTEND>20261119
${transacoes
  .map(
    ([id, dia, valor]) =>
      `<STMTTRN><TRNTYPE>OTHER<DTPOSTED>${dia}<TRNAMT>${valor}<FITID>${id}<MEMO>Teste ${id}</STMTTRN>`,
  )
  .join('\n')}
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

describe('contas a pagar', () => {
  const conta = (extra: Record<string, unknown> = {}) => ({
    fornecedorId: FORNECEDOR,
    descricao: 'Serviço',
    valorCentavos: 100_001,
    vencimento: '2026-11-25',
    planoContaId: LIMPEZA,
    ...extra,
  });
  const criar = async (extra: Record<string, unknown> = {}) =>
    f.ok('contaPagarCriar', 'carlos', { corpo: conta(extra) });
  const aprovar = (id: string, quem: Nome) =>
    f.chamar('contaPagarAprovar', quem, { params: { id }, corpo: {} });
  const pagar = (id: string, extra: Record<string, unknown> = {}) =>
    f.chamar('contaPagarRegistrarPagamento', 'carlos', {
      params: { id },
      corpo: { pagoEm: '2026-11-20', contaFinanceiraId: CONTA, ...extra },
    });

  it('acima do limite só o conselho aprova, com pessoas diferentes; paga uma vez só', async () => {
    const c = await criar();
    expect(c).toMatchObject({ status: 'aguardando_aprovacao', aprovacoesNecessarias: 2 });
    expect((await aprovar(c.id, 'carlos')).statusCode).toBe(403);
    expect((await pagar(c.id)).json().codigo).toBe('estado_invalido');

    const duplo = await Promise.all([aprovar(c.id, 'marta'), aprovar(c.id, 'marta')]);
    expect(duplo.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect((await f.ok('contaPagarObter', 'marta', { params: { id: c.id } })).status).toBe(
      'aguardando_aprovacao',
    );
    expect((await aprovar(c.id, 'rafael')).json()).toMatchObject({ status: 'aprovada' });

    const alheia = { contaFinanceiraId: idFixo('conta:aurora:corrente') };
    expect((await pagar(c.id, alheia)).statusCode).toBe(400);
    expect((await pagar(c.id, { pagoEm: '2026-11-21' })).statusCode).toBe(400);
    const r = await Promise.all([pagar(c.id), pagar(c.id)]);
    expect(r.map((x) => x.statusCode).sort()).toEqual([200, 409]);
    const { lancamentoId } = r.find((x) => x.statusCode === 200)!.json();
    const feitos = await f.noJardim((tx) =>
      tx.select().from(schema.lancamentos).where(eq(schema.lancamentos.historico, 'Serviço')),
    );
    expect(feitos.map((l) => [l.id, l.valorCentavos, l.tipo])).toEqual([
      [lancamentoId, 100_001, 'despesa'],
    ]);

    // Estornado o pagamento, a conta volta a aprovada e aceita outro.
    await f.ok('lancamentoEstornar', 'carlos', {
      params: { id: lancamentoId },
      corpo: { justificativa: 'Conta errada' },
    });
    expect(await f.ok('contaPagarObter', 'marta', { params: { id: c.id } })).toMatchObject({
      status: 'aprovada',
      pagoEm: null,
      lancamentoId: null,
    });
    const anexo = await f.arquivo();
    expect((await pagar(c.id, { comprovanteArquivoId: anexo })).statusCode).toBe(200);
  });

  it('no limite decide o síndico; reprovar exige motivo e encerra', async () => {
    const a = await criar({ valorCentavos: 100_000, enviarParaAprovacao: false });
    expect(a).toMatchObject({ status: 'rascunho', aprovacoesNecessarias: 0 });
    expect((await aprovar(a.id, 'carlos')).statusCode).toBe(409);
    const enviada = () => f.chamar('contaPagarEnviar', 'carlos', { params: { id: a.id } });
    expect((await enviada()).statusCode).toBe(200);
    expect((await enviada()).statusCode).toBe(409);
    expect((await aprovar(a.id, 'marta')).statusCode).toBe(403);
    expect((await aprovar(a.id, 'carlos')).json()).toMatchObject({ status: 'aprovada' });
    const cancelar = (id: string) => f.chamar('contaPagarCancelar', 'carlos', { params: { id } });
    expect((await cancelar(a.id)).json()).toMatchObject({ status: 'cancelada' });
    expect((await pagar(a.id)).statusCode).toBe(409);

    const b = await criar();
    const reprovar = (comentario?: string) =>
      f.chamar('contaPagarReprovar', 'marta', { params: { id: b.id }, corpo: { comentario } });
    expect((await reprovar()).statusCode).toBe(400);
    expect((await reprovar('Caro demais')).json()).toMatchObject({
      status: 'reprovada',
      aprovacoes: [{ membroNome: 'Marta Conselheira', comentario: 'Caro demais' }],
    });
    expect((await aprovar(b.id, 'rafael')).statusCode).toBe(409);
  });

  it('a maioria do conselho conta pessoas e usa a regra do momento do envio', async () => {
    await f.configurar({ aprovacao: { maioriaDoConselho: true } });
    const c = await criar();
    // Duas pessoas (três vínculos): a maioria são 2.
    expect(c.aprovacoesNecessarias).toBe(2);
    await f.configurar({});
    // As duas últimas aprovações ao mesmo tempo: uma precisa enxergar a outra.
    const juntas = await Promise.all([aprovar(c.id, 'marta'), aprovar(c.id, 'rafael')]);
    expect(juntas.map((r) => r.statusCode)).toEqual([200, 200]);
    expect((await f.ok('contaPagarObter', 'marta', { params: { id: c.id } })).status).toBe(
      'aprovada',
    );
    for (const extra of [
      { fornecedorId: idFixo('fornecedor:aurora:limpeza') },
      { planoContaId: idFixo('plano:aurora:2.8') },
      { planoContaId: idFixo('plano:jardim:1.1') },
      { anexoArquivoId: await f.arquivo(ID.aurora) },
    ]) {
      const r = await f.chamar('contaPagarCriar', 'carlos', { corpo: conta(extra) });
      expect(r.statusCode, JSON.stringify(extra)).toBe(400);
    }
  });

  it('nunca exige mais aprovações que os conselheiros ativos; sem nenhum, recusa o envio', async () => {
    await f.configurar({ aprovacao: { aprovacoesNecessarias: 5 } });
    expect((await criar()).aprovacoesNecessarias).toBe(2);
    const ativo = (valor: boolean) =>
      f.noJardim((tx) =>
        tx
          .update(schema.membros)
          .set({ ativo: valor })
          .where(eq(schema.membros.papel, 'conselheiro'))
          .returning({ id: schema.membros.id }),
      );
    const desativados = await ativo(false);
    try {
      const r = await f.chamar('contaPagarCriar', 'carlos', { corpo: conta() });
      expect([r.statusCode, r.json().erro]).toEqual([
        409,
        expect.stringContaining('não tem conselheiro ativo'),
      ]);
      const rascunho = await criar({ enviarParaAprovacao: false });
      expect(rascunho.status).toBe('rascunho');
      const envio = await f.chamar('contaPagarEnviar', 'carlos', { params: { id: rascunho.id } });
      expect(envio.statusCode).toBe(409);
    } finally {
      await ativo(true);
      await f.configurar({});
    }
    expect(desativados.length).toBeGreaterThan(0);
  });

  it('bloqueia o conselheiro que é o fornecedor, por CPF ou por CNPJ de prestador', async () => {
    const ana = await f.ok('fornecedorCriar', 'carlos', {
      corpo: { nome: 'Pessoa física', documento: CPF },
    });
    const c = await criar({ fornecedorId: ana.id });
    const semCpf = await aprovar(c.id, 'marta');
    expect([semCpf.statusCode, semCpf.json().erro]).toEqual([
      403,
      expect.stringContaining('não tem CPF'),
    ]);
    await comPlataforma(f.amb.banco.db, async (tx) => {
      const cpf = (usuario: string, numero: string) =>
        tx
          .update(schema.usuarios)
          .set({ cpfHash: hashCpf(f.amb.config, numero) })
          .where(eq(schema.usuarios.id, usuario));
      await cpf(ID.marta, CPF);
      await cpf(ID.rafael, '11144477735');
      await tx.insert(schema.prestadores).values({
        usuarioId: ID.rafael,
        nome: 'Limpeza Fictícia',
        documento: '11222333000181',
        email: 'limpeza@kondify.test',
      });
    });
    expect((await aprovar(c.id, 'marta')).json().erro).toContain('Você é o fornecedor');
    expect((await aprovar(c.id, 'rafael')).statusCode).toBe(200);
    const daEmpresa = await criar();
    expect((await aprovar(daEmpresa.id, 'rafael')).json().erro).toContain('Você é o fornecedor');
  });
});

describe('conciliação OFX', () => {
  const importar = (arquivoId: string) =>
    f.chamar('conciliacaoOfx', 'carlos', { corpo: { contaFinanceiraId: CONTA, arquivoId } });
  const abertas = async (tipo: string) =>
    (await f.ok('conciliacaoListar', 'rafael', { query: { status: 'aberta' } })).itens.filter(
      (p) => p.tipo === tipo,
    );
  const resolver = (id: string, corpo: Record<string, unknown>) =>
    f.chamar('conciliacaoResolver', 'carlos', { params: { id }, corpo });

  it('concilia por valor e data, não importa duas vezes e só vincula valor igual', async () => {
    // Duas cobranças de 1.100,00 no dia 8 e a limpeza de 1.800,00 no dia 5 já estão lançadas. As
    // duas tarifas iguais têm o mesmo FITID e nenhuma pode sumir.
    const arquivo = await enviar(
      'extrato.ofx',
      ofx(
        ['1', '20261109', '1100.00'],
        ['2', '20261108', '1100.00'],
        ['3', '20261105', '-1800.00'],
        ['9', '20261112', '-9.90'],
        ['9', '20261112', '-9.90'],
      ),
    );
    // Qualquer um dos dois pode chegar primeiro; o outro não importa nada.
    const importacoes = (await Promise.all([importar(arquivo), importar(arquivo)]))
      .map((r) => r.json() as { transacoes: number })
      .sort((x, y) => y.transacoes - x.transacoes);
    expect(importacoes).toMatchObject([
      { transacoes: 5, conciliadas: 3, pendencias: 2 },
      { transacoes: 0, conciliadas: 0, pendencias: 0 },
    ]);
    const tarifas = await abertas('extrato_sem_lancamento');
    expect(tarifas.map((p) => [p.valorCentavos, p.criticidade])).toEqual([
      [-990, 'critica'],
      [-990, 'critica'],
    ]);

    const lancar = async (valorCentavos: number) =>
      (
        await f.ok('lancamentoCriar', 'carlos', {
          corpo: {
            contaFinanceiraId: CONTA,
            planoContaId: idFixo('plano:jardim:2.11'),
            tipo: 'despesa',
            valorCentavos,
            data: '2026-11-12',
            historico: 'Tarifa',
          },
        })
      ).id;
    const [p, q] = tarifas;
    const vincular = (id: string, lancamentoId: string) =>
      resolver(id, { acao: 'vincular_lancamento', lancamentoId });
    const certo = await lancar(990);
    expect((await vincular(p!.id, await lancar(991))).statusCode).toBe(400);
    expect((await vincular(p!.id, idFixo('lanc:aurora:limpeza:2026-11'))).statusCode).toBe(400);
    expect((await resolver(p!.id, { acao: 'criar_lancamento' })).statusCode).toBe(400);
    expect((await resolver(p!.id, { acao: 'justificar' })).statusCode).toBe(400);
    const duplo = await Promise.all([vincular(p!.id, certo), vincular(q!.id, certo)]);
    expect(duplo.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect((await vincular(p!.id, certo)).statusCode).toBe(409);

    // Estornar o lançamento conciliado reabre a pendência do banco.
    expect(await abertas('extrato_sem_lancamento')).toHaveLength(1);
    await f.ok('lancamentoEstornar', 'carlos', {
      params: { id: certo },
      corpo: { justificativa: 'Engano' },
    });
    const reabertas = await abertas('extrato_sem_lancamento');
    expect(reabertas).toHaveLength(2);
    for (const r of reabertas)
      expect((await vincular(r.id, await lancar(990))).statusCode).toBe(200);
    expect(await abertas('extrato_sem_lancamento')).toHaveLength(0);
  });

  it('avisa do lançamento que não está no extrato e resolve quando ele aparece', async () => {
    const corpo = {
      contaFinanceiraId: CONTA,
      planoContaId: LIMPEZA,
      tipo: 'despesa',
      valorCentavos: 4321,
      data: '2026-11-18',
      historico: 'Sem extrato',
    };
    await f.ok('lancamentoCriar', 'carlos', { corpo });
    const avisos = async () =>
      (await abertas('lancamento_sem_extrato')).filter((p) => p.valorCentavos === -4321).length;
    await importar(await enviar('a.ofx', ofx(['50', '20261101', '1.00'])));
    await importar(await enviar('a.ofx', ofx(['50', '20261101', '1.00'])));
    expect(await avisos()).toBe(1);
    await importar(await enviar('b.ofx', ofx(['51', '20261119', '-43.21'])));
    expect(await avisos()).toBe(0);
    const [sobra] = await abertas('extrato_sem_lancamento');
    const justificada = await resolver(sobra!.id, {
      acao: 'justificar',
      justificativa: 'Depósito de teste do banco',
    });
    expect(justificada.json()).toMatchObject({ status: 'justificada' });
  });

  it('recusa rápido o OFX feito para travar o servidor', () => {
    const n = 100_000;
    const aninhado = '<A>'.repeat(n) + '</B>'.repeat(n);
    for (const corpo of [
      '<!--'.repeat(n),
      aninhado,
      // Tentativas de enganar a conferência com tags que o leitor ignora.
      '<A><!--</A>-->'.repeat(n),
      `<X>${String.fromCharCode(0xa0)}${aninhado}</X>`,
    ])
      expect(() => lerExtrato(Buffer.from(`</A><A><OFX>${corpo}`, 'latin1'))).toThrow('malformado');
    const bom = lerExtrato(Buffer.from(ofx(['1', '20261109', '1.00'])));
    expect(bom.transacoes).toHaveLength(1);
  });

  it('recusa arquivo que não é OFX, de outro condomínio ou que sumiu', async () => {
    const pdf = await enviar('nota.pdf', '%PDF-1.7\n%%EOF\n');
    expect((await importar(pdf)).json().erro).toContain('OFX');
    expect((await importar(await f.arquivo(ID.aurora))).statusCode).toBe(400);
    expect((await importar(await f.arquivo())).statusCode).toBe(404);
  });

  it('lista as pendências por cursor, sem cortar nem repetir', async () => {
    const listar = (query: Record<string, string>) =>
      f.ok('conciliacaoListar', 'rafael', { query });
    const todas = (await listar({ limite: '100' })).itens;
    expect(todas.length).toBeGreaterThan(1);
    const vistas: string[] = [];
    let cursor: string | null | undefined;
    do {
      const p = await listar({ limite: '1', ...(cursor && { cursor }) });
      vistas.push(...p.itens.map((x) => x.id));
      cursor = p.proximoCursor;
    } while (cursor);
    expect(vistas).toEqual(todas.map((x) => x.id));
  });
});

describe('orçamento', () => {
  it('substitui o ano sem duplicar e sugere a taxa pelas despesas menos outras receitas', async () => {
    const item = (codigo: string, valorMensalCentavos: number, condominio = 'jardim') => ({
      planoContaId: idFixo(`plano:${condominio}:${codigo}`),
      valorMensalCentavos,
    });
    const salvar = (itens: unknown[]) =>
      f.chamar('orcamentoSalvar', 'carlos', { corpo: { ano: 2026, itens } });
    await Promise.all([salvar([item('2.1', 1)]), salvar([item('2.1', 2)])]);
    const r = await salvar([
      item('2.8', 200_000),
      item('2.1', 500_000),
      item('1.1', 800_000),
      item('1.5', 30_000),
    ]);
    expect(r.json(), r.body).toMatchObject({
      totalAnualCentavos: 8_400_000,
      taxaOrdinariaSugeridaCentavos: 670_000,
    });
    expect((await f.ok('orcamentosListar', 'marta')).itens).toHaveLength(1);
    expect((await salvar([item('2.1', 1), item('2.1', 1)])).statusCode).toBe(400);
    expect((await salvar([item('2.1', 1, 'aurora')])).statusCode).toBe(400);
    expect((await f.ok('orcamentosListar', 'marta')).itens[0]!.itens).toHaveLength(4);
  });
});

it('ciclo completo com o simulado, da geração à transparência', async () => {
  await f.configurar({ cobranca: { diaVencimento: 10, valorOrdinariaMensal: 800_000 } });
  await f.conectarSimulado();
  const corpo = { competencia: '2026-12' };

  // Gerar e aprovar (com registro no banco).
  const lote = await f.ok('cobrancasLote', 'carlos', { corpo });
  const emitidas = await f.ok('cobrancasAprovarLote', 'carlos', { corpo });
  expect([lote.quantidade, emitidas.quantidade]).toEqual([8, 8]);

  // Pagar no banco simulado e baixar pelo evento.
  await f.irPara('2026-12-10');
  const banco = criarProvedorSimulado({ nodeEnv: 'test' });
  const cred = { campos: { segredoWebhook: 'segredo-de-teste' } };
  for (const c of emitidas.cobrancas) {
    const registrada = await banco.registrarCobranca(cred, {
      id: c.id,
      seuNumero: '1',
      valorCentavos: c.valorCentavos,
      vencimento: c.vencimento,
      emissao: '2026-11-20',
      pagador: { nome: 'x', documento: '' },
    });
    expect(registrada.nossoNumero).toBe(c.nossoNumero);
    const { evento } = banco.pagar(cred, registrada, { data: '2026-12-10' });
    const baixar = () =>
      f.noJardim((tx) =>
        baixarCobranca(
          tx,
          ID.jardim,
          {
            cobrancaId: c.id,
            pagoEm: evento.dataCredito!,
            valorPagoCentavos: evento.valorPagoCentavos!,
            contaFinanceiraId: CONTA,
            origem: 'banco',
            usuarioId: null,
          },
          f.amb.relogio.agora(),
        ),
      );
    expect([await baixar(), await baixar()]).toEqual(['baixada', 'ja_baixada']);
  }
  await f.ok('lancamentoCriar', 'carlos', {
    corpo: {
      contaFinanceiraId: CONTA,
      planoContaId: LIMPEZA,
      tipo: 'despesa',
      valorCentavos: 180_000,
      data: '2026-12-05',
      historico: 'Limpeza de dezembro',
      fornecedorId: FORNECEDOR,
    },
  });

  // Fechar: só mês terminado, e sem anexo exige justificativa.
  const fechar = (mes: string, justificativas = {}) =>
    f.chamar('competenciaFechar', 'carlos', { params: { mes }, corpo: justificativas });
  const gerar = () => f.chamar('prestacaoCriar', 'carlos', { corpo });
  expect((await fechar('2026-12')).json().erro).toContain('terminou');
  await f.irPara('2027-01-05');
  expect((await gerar()).json().erro).toContain('Feche o mês');
  const ok = { justificativaAnexos: 'Nota a caminho', justificativaPendencias: 'Sem extrato' };
  // O mês anterior com lançamentos (11/2026 do seed) precisa estar fechado antes.
  expect((await fechar('2026-12', ok)).json().erro).toBe('Feche antes o mês 11/2026.');
  expect((await fechar('2026-11', ok)).statusCode).toBe(200);
  expect((await fechar('2026-12')).json().erro).toContain('sem anexo');
  const duplo = await Promise.all([fechar('2026-12', ok), fechar('2026-12', ok)]);
  expect(duplo.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  expect(duplo.find((r) => r.statusCode === 200)!.json()).toMatchObject({
    status: 'fechada',
    fechadaPor: 'Carlos Síndico',
  });

  // Prestação de contas: fecha a conta saldo inicial + receitas - despesas = saldo final.
  const [p, repetida] = (await Promise.all([gerar(), gerar()])).map((r) => r.json());
  expect(repetida.id).toBe(p.id);
  expect(repetida.documentoId).toBe(p.documentoId);
  const b = p.balancete;
  const soma = (itens: { valorCentavos: number }[]) =>
    itens.reduce((s, i) => s + i.valorCentavos, 0);
  expect(b.receitas).toEqual([
    { grupo: 'Taxa ordinária', valorCentavos: 800_000 },
    { grupo: 'Fundo de reserva', valorCentavos: 80_000 },
  ]);
  expect(b.despesas).toEqual([{ grupo: 'Limpeza', valorCentavos: 180_000 }]);
  expect(
    b.saldoFinalPorConta.reduce(
      (s: number, c: { saldoCentavos: number }) => s + c.saldoCentavos,
      0,
    ),
  ).toBe(b.saldoInicialCentavos + soma(b.receitas) - soma(b.despesas));
  expect(b.orcadoRealizado).toContainEqual({
    grupo: 'Limpeza',
    orcadoCentavos: 200_000,
    realizadoCentavos: 180_000,
  });
  // As 6 cobranças do seed seguem vencidas.
  expect(b.inadimplenciaCentavos).toBe(660_000);

  const params = { id: p.id as string };
  const passo = (
    nome: 'prestacaoEnviar' | 'prestacaoAprovar' | 'prestacaoDevolver' | 'prestacaoPublicar',
    quem: Nome,
  ) =>
    f.chamar(nome, quem, {
      params,
      corpo: nome === 'prestacaoDevolver' ? { comentario: 'Faltou a nota' } : undefined,
    });
  const visibilidade = async (id: string) =>
    (
      await f.noJardim((tx) =>
        tx.select().from(schema.documentos).where(eq(schema.documentos.id, id)),
      )
    )[0]!.visibilidade;
  const publicadas = async () =>
    (await f.ok('mTransparencia', 'pedro', { query: corpo })).prestacoesPublicadas;

  expect((await passo('prestacaoPublicar', 'carlos')).statusCode).toBe(409);
  expect((await passo('prestacaoEnviar', 'carlos')).statusCode).toBe(200);
  expect((await gerar()).statusCode).toBe(409);
  expect((await passo('prestacaoAprovar', 'carlos')).statusCode).toBe(403);
  expect((await passo('prestacaoDevolver', 'marta')).json().comentarios).toMatchObject([
    { autor: 'Marta Conselheira', texto: 'Faltou a nota' },
  ]);
  // Devolvida: precisa ser gerada de novo antes de enviar.
  expect((await passo('prestacaoEnviar', 'carlos')).statusCode).toBe(409);
  const nova = (await gerar()).json();
  expect(nova).toMatchObject({ id: p.id, status: 'rascunho' });
  expect(nova.documentoId).not.toBe(p.documentoId);
  expect((await passo('prestacaoEnviar', 'carlos')).statusCode).toBe(200);
  expect((await passo('prestacaoAprovar', 'marta')).json().status).toBe('aprovada');
  expect(await publicadas()).toEqual([]);
  expect(await visibilidade(nova.documentoId)).toBe('conselho');
  expect((await passo('prestacaoPublicar', 'carlos')).json().status).toBe('publicada');
  expect(await publicadas()).toMatchObject([
    { id: p.id, competencia: '2026-12', documentoId: nova.documentoId },
  ]);
  expect(await visibilidade(nova.documentoId)).toBe('publica');
  expect(await visibilidade(p.documentoId)).toBe('conselho');
  // Enviada: o conselho é avisado uma vez (o segundo envio usa a mesma chave).
  const enviada = await avisosNaFila(f.amb.banco, `prestacao:${p.id}:enviada:`);
  expect(enviada.map((a) => a.usuarioId)).toContain(ID.marta);
  expect(enviada.map((a) => a.usuarioId)).not.toContain(ID.pedro);
  expect(new Set(enviada.map((a) => a.usuarioId)).size).toBe(enviada.length);
  expect(enviada[0]).toMatchObject({
    categoria: 'aprovacao',
    titulo: 'Prestação de contas para aprovar',
  });
  expect(enviada[0]!.corpoEmail).toContain('12/2026');
  // Publicada: os moradores, nunca quem publicou.
  const publicada = await avisosNaFila(f.amb.banco, `prestacao:${p.id}:publicada:`);
  expect(publicada.map((a) => a.usuarioId)).toEqual(expect.arrayContaining([ID.julia, ID.pedro]));
  expect(publicada.map((a) => a.usuarioId)).not.toContain(ID.carlos);
  expect(publicada[0]).toMatchObject({
    categoria: 'comunicado',
    titulo: 'Prestação de contas publicada',
  });

  // Reabrir: só o último mês fechado, e a prestação publicada sai do ar.
  const reabrir = (mes: string) =>
    f.chamar('competenciaReabrir', 'carlos', {
      params: { mes },
      corpo: { justificativa: 'Nota nova' },
    });
  expect((await reabrir('2026-11')).json().erro).toContain('12/2026');
  expect((await reabrir('2026-12')).json()).toMatchObject({ status: 'aberta', fechadaPor: null });
  expect((await reabrir('2026-12')).statusCode).toBe(409);
  expect(await publicadas()).toEqual([]);
  expect(await visibilidade(nova.documentoId)).toBe('conselho');
  const devolvida = await f.ok('prestacaoObter', 'rafael', { params });
  expect(devolvida).toMatchObject({ status: 'devolvida', publicadaEm: null });
  expect(devolvida.comentarios.at(-1)!.texto).toContain('Nota nova');
});

describe('exportação ao contador', () => {
  it('protege contra fórmulas e formata valores sem float', () => {
    for (const perigoso of ['=1+1', '+1', '-1', '@x', '\t=1', ' =1', '\r=1'])
      expect(celulaCsv(perigoso)).toBe(`"'${perigoso}"`);
    expect(celulaCsv('Nota "A"; 10')).toBe('"Nota ""A""; 10"');
    expect([0, 5, -5, 123_456].map(valorCsv)).toEqual(['0,00', '0,05', '-0,05', '1234,56']);
  });

  it('gera CSV e ZIP com o anexo intacto, só para quem pode', async () => {
    const pdf = Buffer.from('%PDF-1.7\nconteudo da nota\n%%EOF\n');
    const anexo = await enviar('nota fiscal.pdf', pdf);
    for (const historico of ['=HYPERLINK("http://mau.test")', 'Segunda linha'])
      await f.ok('lancamentoCriar', 'carlos', {
        corpo: {
          contaFinanceiraId: CONTA,
          planoContaId: LIMPEZA,
          tipo: 'despesa',
          valorCentavos: 1234,
          data: '2027-01-03',
          historico,
          documentoArquivoId: anexo,
        },
      });
    const corpo = { competencia: '2027-01', colunas: ['historico', 'valor', 'documento'] };
    expect((await f.chamar('exportacaoContador', 'marta', { corpo })).statusCode).toBe(403);
    const e = await f.ok('exportacaoContador', 'rafael', { corpo });
    expect(e.status).toBe('pronta');
    const baixar = async (formato: string) => {
      const r = await f.chamar('exportacaoBaixar', 'rafael', {
        params: { id: e.id },
        query: { formato },
      });
      expect(r.statusCode, r.body.slice(0, 200)).toBe(200);
      return r.rawPayload;
    };
    const csv = (await baixar('csv')).toString('utf8');
    expect(csv.startsWith('\ufeff"Histórico";"Valor";"Documento"\r\n')).toBe(true);
    expect(csv).toContain(
      `"'=HYPERLINK(""http://mau.test"")";-12,34;"anexos/0001-nota fiscal.pdf"`,
    );
    const zip = await baixar('zip');
    expect(zip.subarray(0, 4).toString('latin1')).toBe('PK\x03\x04');
    // Diretório central: CSV + um anexo (usado por dois lançamentos), com tamanho e posição certos.
    const fim = zip.length - 22;
    expect([zip.readUInt32LE(fim), zip.readUInt16LE(fim + 10)]).toEqual([0x06054b50, 2]);
    const inicio = zip.readUInt32LE(fim + 16);
    const segundo = inicio + 46 + zip.readUInt16LE(inicio + 28);
    expect(zip.readUInt32LE(segundo)).toBe(0x02014b50);
    const local = zip.readUInt32LE(segundo + 42);
    const dados = local + 30 + zip.readUInt16LE(local + 26);
    const extraido = zip.subarray(dados, dados + zip.readUInt32LE(segundo + 20));
    const resumo = (b: Buffer) => createHash('sha256').update(b).digest('hex');
    expect(resumo(extraido)).toBe(resumo(pdf));

    const semAnexos = await f.ok('exportacaoContador', 'rafael', {
      corpo: { ...corpo, incluirAnexos: false },
    });
    expect(semAnexos.urlZip).toBeNull();
    // Anexo que sumiu do disco: erro claro, nunca um pacote incompleto.
    await f.ok('lancamentoCriar', 'carlos', {
      corpo: {
        contaFinanceiraId: CONTA,
        planoContaId: LIMPEZA,
        tipo: 'despesa',
        valorCentavos: 1,
        data: '2027-01-04',
        historico: 'x',
        documentoArquivoId: await f.arquivo(),
      },
    });
    expect((await f.chamar('exportacaoContador', 'rafael', { corpo })).statusCode).toBe(409);
  });
});

it('o PDF aceita texto longo, sem espaços e com caracteres fora da fonte', async () => {
  const pdf = await gerarPdf(
    'Título — com travessão e emoji \u{1F3E2}',
    Array.from({ length: 80 }, (_, i) => ({ texto: 'x'.repeat(300), valor: `R$ ${i}` })),
  );
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
});
