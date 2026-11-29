import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { criarProvedorCnab240, criarProvedorCnab400 } from '../src/adaptadores/cnab.js';
import {
  gerarRemessa240,
  jurosDiarios,
  lerRetorno240,
  tipoMovimento240,
} from '../src/cnab/cnab240.js';
import {
  dvNossoNumeroBradesco,
  gerarRemessa400,
  lerRetorno400,
  tipoOcorrencia400,
} from '../src/cnab/cnab400.js';
import { LAYOUTS } from '../src/cnab/layouts.js';
import { A, linhasDoArquivo, montarRegistro, N, textoCnab } from '../src/cnab/registro.js';
import type { BancoCnab, ItemRemessa, OpcoesRemessa } from '../src/tipos.js';
import { cobrancaExemplo, fixture } from './apoio.js';

/** Para regravar as referências depois de conferir manualmente: ATUALIZAR_REFERENCIAS=1. */
function conferirReferencia(nome: string, conteudo: string) {
  const caminho = fileURLToPath(new URL(`../fixtures/${nome}`, import.meta.url));
  if (process.env.ATUALIZAR_REFERENCIAS === '1') writeFileSync(caminho, conteudo);
  expect(conteudo).toBe(readFileSync(caminho, 'utf8'));
}

const geradoEm = new Date('2026-12-01T13:30:45Z'); // 10:30:45 em São Paulo
const opcoes = (banco: BancoCnab): OpcoesRemessa => ({
  banco,
  cnpj: '12.345.678/0001-95',
  nomeEmpresa: 'Condomínio Jardim das Flores',
  agencia: '1234',
  agenciaDv: '5',
  conta: '56789',
  contaDv: '0',
  convenio: '4321',
  carteira: '9',
  sequencial: 42,
  geradoEm,
});
const itens: ItemRemessa[] = [
  { ...cobrancaExemplo, nossoNumero: '1001' },
  {
    ...cobrancaExemplo,
    id: '7a1c1d3e-5a7b-4c2d-9e8f-0a1b2c3d4e60',
    seuNumero: '2026120002',
    nossoNumero: '1002',
    valorCentavos: 41000,
    multaPontosBase: undefined,
    jurosMensalPontosBase: undefined,
    pagador: { nome: 'Empresa Ação Ltda', documento: '11.222.333/0001-81' },
    instrucao: 'baixar',
  },
];
const campo = (linha: string, de: number, ate: number) => linha.slice(de - 1, ate);

describe('motor de registros', () => {
  it('recusa layout com buraco, sobreposição ou tamanho errado', () => {
    expect(() => montarRegistro(240, [N(1, 3, '1'), N(5, 240, 0)])).toThrow(/esperado 4/);
    expect(() => montarRegistro(240, [N(1, 239, 0)])).toThrow(/esperado 240/);
    expect(() => montarRegistro(240, [N(1, 3, 'AB'), A(4, 240, '')])).toThrow(/numérico/);
    expect(() => montarRegistro(240, [N(1, 3, 1234, 'banco'), A(4, 240, '')])).toThrow(/banco/);
  });
  it('texto sem acento e maiúsculo', () => {
    expect(textoCnab('Ação São João ç #1')).toBe('ACAO SAO JOAO C  1');
  });
  it('linhas: aceita brancos finais cortados e recusa linha longa', () => {
    expect(linhasDoArquivo('﻿abc\r\n\r\n', 240)[0]).toHaveLength(240);
    expect(() => linhasDoArquivo('x'.repeat(241), 240)).toThrow(/mais de 240/);
  });
  it('juros diários pela taxa mensal / 30', () => {
    expect(jurosDiarios(35075, 100)).toBe(12); // 350,75 * 1% = 3,51 / 30 = 0,117 -> 0,12
    expect(jurosDiarios(35075, undefined)).toBe(0);
  });
});

describe('CNAB 240 remessa', () => {
  const r = gerarRemessa240(itens, opcoes('sicoob'));
  const linhas = r.conteudo.split('\r\n').slice(0, -1);

  it('confere com o arquivo de referência e tem registros de 240 posições com CRLF', () => {
    conferirReferencia('cnab240/remessa-sicoob-referencia.rem', r.conteudo);
    expect(r.nomeArquivo).toBe('KONDIFY_CNAB240_756_20261201_000042.REM');
    expect(r.conteudo.endsWith('\r\n')).toBe(true);
    expect(linhas).toHaveLength(2 + 3 * 2 + 2);
    for (const l of linhas) expect(l).toHaveLength(240);
  });

  it('header de arquivo posição a posição (Febraban)', () => {
    const h = linhas[0]!;
    expect(campo(h, 1, 3)).toBe('756');
    expect(campo(h, 4, 7)).toBe('0000');
    expect(campo(h, 8, 8)).toBe('0');
    expect(campo(h, 18, 18)).toBe('2');
    expect(campo(h, 19, 32)).toBe('12345678000195');
    expect(campo(h, 33, 52)).toBe('4321'.padEnd(20));
    expect(campo(h, 53, 58)).toBe('012345');
    expect(campo(h, 59, 71)).toBe('0000000567890');
    expect(campo(h, 73, 102)).toBe('CONDOMINIO JARDIM DAS FLORES  ');
    expect(campo(h, 103, 132).trim()).toBe('SICOOB');
    expect(campo(h, 143, 143)).toBe('1');
    expect(campo(h, 144, 151)).toBe('01122026');
    expect(campo(h, 152, 157)).toBe('103045');
    expect(campo(h, 158, 163)).toBe('000042');
    expect(campo(h, 164, 166)).toBe('081');
  });

  it('header de lote', () => {
    const hl = linhas[1]!;
    expect(campo(hl, 4, 9)).toBe('00011R');
    expect(campo(hl, 10, 11)).toBe('01');
    expect(campo(hl, 14, 16)).toBe('040');
    expect(campo(hl, 19, 33)).toBe('012345678000195');
    expect(campo(hl, 184, 191)).toBe('00000042');
    expect(campo(hl, 192, 199)).toBe('01122026');
  });

  it('segmentos P, Q e R da primeira cobrança', () => {
    const [p, q, rr] = [linhas[2]!, linhas[3]!, linhas[4]!];
    expect(campo(p, 8, 17)).toBe('300001P 01');
    expect(campo(p, 38, 57)).toBe('00000000000000001001');
    expect(campo(p, 58, 58)).toBe('9');
    expect(campo(p, 63, 77)).toBe('2026120001     ');
    expect(campo(p, 78, 85)).toBe('05122026');
    expect(campo(p, 86, 100)).toBe('000000000035075');
    expect(campo(p, 110, 117)).toBe('25112026');
    expect(campo(p, 118, 118)).toBe('1');
    expect(campo(p, 127, 141)).toBe('000000000000012');
    expect(campo(p, 196, 220).trim()).toBe('2026120001');
    expect(campo(p, 228, 229)).toBe('09');
    expect(campo(q, 8, 17)).toBe('300002Q 01');
    expect(campo(q, 18, 33)).toBe('1000052998224725');
    expect(campo(q, 34, 73).trim()).toBe('MARIA DA CONCEICAO TESTE');
    expect(campo(q, 74, 113).trim()).toBe('RUA DAS FLORES 100 APTO 101');
    expect(campo(q, 129, 136)).toBe('01001000');
    expect(campo(q, 137, 151).trim()).toBe('SAO PAULO');
    expect(campo(q, 152, 153)).toBe('SP');
    expect(campo(rr, 8, 17)).toBe('300003R 01');
    expect(campo(rr, 66, 66)).toBe('2');
    expect(campo(rr, 67, 74)).toBe('06122026');
    expect(campo(rr, 75, 89)).toBe('000000000000200');
  });

  it('segunda cobrança: pedido de baixa, PJ, sem juros nem multa', () => {
    const [p, q, rr] = [linhas[5]!, linhas[6]!, linhas[7]!];
    expect(campo(p, 16, 17)).toBe('02');
    expect(campo(p, 118, 118)).toBe('3');
    expect(campo(q, 18, 33)).toBe('2011222333000181');
    expect(campo(q, 34, 73).trim()).toBe('EMPRESA ACAO LTDA');
    expect(campo(rr, 66, 89)).toBe('0'.repeat(24));
  });

  it('trailers com quantidades e total em centavos', () => {
    const [tl, ta] = [linhas[8]!, linhas[9]!];
    expect(campo(tl, 8, 8)).toBe('5');
    expect(campo(tl, 18, 23)).toBe('000008');
    expect(campo(tl, 24, 29)).toBe('000002');
    expect(campo(tl, 30, 46)).toBe('00000000000076075');
    expect(campo(ta, 4, 8)).toBe('99999');
    expect(campo(ta, 18, 23)).toBe('000001');
    expect(campo(ta, 24, 29)).toBe('000010');
  });

  it('cada banco usa o próprio código, nome e versão; BB alinha o nosso número à esquerda', () => {
    for (const banco of Object.keys(LAYOUTS) as BancoCnab[]) {
      const l = gerarRemessa240(itens, opcoes(banco)).conteudo.split('\r\n');
      expect(campo(l[0]!, 1, 3)).toBe(LAYOUTS[banco].codigo);
      expect(campo(l[0]!, 164, 166)).toBe(LAYOUTS[banco].versaoArquivo240);
    }
    const bb = gerarRemessa240(itens, opcoes('bb')).conteudo.split('\r\n');
    expect(campo(bb[2]!, 38, 57)).toBe('1001'.padEnd(20));
  });

  it('valida as cobranças', () => {
    expect(() => gerarRemessa240([], opcoes('itau'))).toThrow(/sem cobranças/);
    expect(() => gerarRemessa240([{ ...cobrancaExemplo }], opcoes('itau'))).toThrow(/nosso número/);
    expect(() => gerarRemessa240([{ ...itens[0]!, valorCentavos: 0 }], opcoes('itau'))).toThrow(
      /valor/,
    );
    expect(() =>
      gerarRemessa240([{ ...itens[0]!, pagador: { nome: 'x', documento: '123' } }], opcoes('itau')),
    ).toThrow(/CPF/);
  });
});

describe('CNAB 240 retorno', () => {
  it('baixa as cobranças certas com valor pago em centavos', () => {
    const eventos = lerRetorno240(fixture('cnab240/retorno-sicoob.ret'));
    expect(eventos.map((e) => [e.tipo, e.ref.nossoNumero, e.valorPagoCentavos])).toEqual([
      ['paga', '1001', 35777],
      ['registrada', '1002', undefined],
      ['paga', '1003', 35075],
      ['cancelada', '1004', undefined],
    ]);
    expect(eventos[0]).toMatchObject({
      provedor: 'cnab240',
      ref: { nossoNumero: '1001', seuNumero: '2026120001' },
      valorTituloCentavos: 35075,
      jurosMultaCentavos: 702,
      tarifaCentavos: 250,
      dataOcorrencia: '2026-12-08',
      dataCredito: '2026-12-09',
      codigo: '06',
      exigeConfirmacao: false,
    });
    expect(eventos[1]!.dataCredito).toBeUndefined();
    expect(new Set(eventos.map((e) => e.idEvento)).size).toBe(4);
    // Reenvio do mesmo arquivo gera os mesmos ids (idempotência).
    expect(lerRetorno240(fixture('cnab240/retorno-sicoob.ret')).map((e) => e.idEvento)).toEqual(
      eventos.map((e) => e.idEvento),
    );
  });

  it('recusa arquivo que não é retorno, banco desconhecido e T sem U', () => {
    const ret = fixture('cnab240/retorno-sicoob.ret');
    const remessa = gerarRemessa240(itens, opcoes('sicoob')).conteudo;
    expect(() => lerRetorno240(remessa)).toThrow(/não é um retorno/);
    expect(() => lerRetorno240('')).toThrow(/não é um retorno/);
    expect(() => lerRetorno240(`999${ret.slice(3)}`)).toThrow(/não suportado/);
    const linhas = ret.split('\r\n');
    linhas.splice(3, 1); // remove o primeiro U
    expect(() => lerRetorno240(linhas.join('\r\n'))).toThrow(/sem segmento U/);
  });

  it('mapa de movimentos', () => {
    expect(['03', '14', '99'].map(tipoMovimento240)).toEqual([
      'rejeitada',
      'vencimento_alterado',
      'aviso',
    ]);
  });
});

describe('CNAB 400 remessa', () => {
  it('Bradesco confere com a referência e posição a posição', () => {
    const r = gerarRemessa400(itens, opcoes('bradesco'));
    conferirReferencia('cnab400/remessa-bradesco-referencia.rem', r.conteudo);
    expect(r.nomeArquivo).toBe('KONDIFY_CNAB400_237_20261201_000042.REM');
    const l = r.conteudo.split('\r\n').slice(0, -1);
    expect(l).toHaveLength(4);
    for (const x of l) expect(x).toHaveLength(400);
    const [h, d, d2, t] = l as [string, string, string, string];
    expect(campo(h, 1, 26)).toBe('01REMESSA01COBRANCA       ');
    expect(campo(h, 27, 46)).toBe('00000000000000004321');
    expect(campo(h, 77, 94)).toBe('237BRADESCO       ');
    expect(campo(h, 95, 100)).toBe('011226');
    expect(campo(h, 109, 117)).toBe('MX0000042');
    expect(campo(h, 395, 400)).toBe('000001');
    expect(campo(d, 21, 37)).toBe('00090123400567890'); // 0 + carteira 009 + agência 01234 + conta 0056789 + DV 0
    expect(campo(d, 38, 62).trim()).toBe('2026120001');
    expect(campo(d, 66, 70)).toBe('20200');
    expect(campo(d, 71, 82)).toBe(`00000001001${dvNossoNumeroBradesco('9', '1001')}`);
    expect(campo(d, 109, 110)).toBe('01');
    expect(campo(d, 121, 126)).toBe('051226');
    expect(campo(d, 127, 139)).toBe('0000000035075');
    expect(campo(d, 151, 156)).toBe('251126');
    expect(campo(d, 161, 173)).toBe('0000000000012');
    expect(campo(d, 219, 234)).toBe('0100052998224725');
    expect(campo(d, 235, 274).trim()).toBe('MARIA DA CONCEICAO TESTE');
    expect(campo(d, 327, 334)).toBe('01001000');
    expect(campo(d, 395, 400)).toBe('000002');
    expect(campo(d2, 66, 70)).toBe('00000');
    expect(campo(d2, 109, 110)).toBe('02');
    expect(campo(d2, 219, 234)).toBe('0211222333000181');
    expect(campo(t, 1, 1)).toBe('9');
    expect(campo(t, 395, 400)).toBe('000004');
  });

  it('DV do nosso número Bradesco (módulo 11, base 7)', () => {
    // Exemplo do manual Bradesco: carteira 19, nosso número 00000000002 -> DV 8.
    expect(dvNossoNumeroBradesco('19', '00000000002')).toBe('8');
    expect(dvNossoNumeroBradesco('09', '00000000006')).toBe('2');
    expect(dvNossoNumeroBradesco('09', '00000000007')).toBe('0'); // resto 0
    expect(dvNossoNumeroBradesco('09', '00000000002')).toBe('P'); // resto 1
  });

  it('Itaú confere com a referência e posição a posição', () => {
    const r = gerarRemessa400(itens, opcoes('itau'));
    conferirReferencia('cnab400/remessa-itau-referencia.rem', r.conteudo);
    const [h, d] = r.conteudo.split('\r\n') as [string, string];
    expect(campo(h, 27, 38)).toBe('123400567890');
    expect(campo(h, 77, 94)).toBe('341BANCO ITAU SA  ');
    expect(campo(d, 2, 17)).toBe('0212345678000195');
    expect(campo(d, 18, 29)).toBe('123400567890');
    expect(campo(d, 63, 70)).toBe('00001001');
    expect(campo(d, 84, 86)).toBe('009');
    expect(campo(d, 108, 110)).toBe('I01');
    expect(campo(d, 127, 142)).toBe('0000000035075341');
    expect(campo(d, 235, 264).trim()).toBe('MARIA DA CONCEICAO TESTE');
    expect(campo(d, 315, 351)).toBe('JARDIM      01001000SAO PAULO      SP');
  });

  it('limites de nosso número e bancos sem layout 400', () => {
    expect(() =>
      gerarRemessa400([{ ...itens[0]!, nossoNumero: '123456789012' }], opcoes('bradesco')),
    ).toThrow(/11 dígitos/);
    expect(() =>
      gerarRemessa400([{ ...itens[0]!, nossoNumero: '123456789' }], opcoes('itau')),
    ).toThrow(/8 dígitos/);
    expect(() => gerarRemessa400(itens, opcoes('caixa'))).toThrow(/Use CNAB 240/);
    expect(() => gerarRemessa400([], opcoes('itau'))).toThrow(/sem cobranças/);
  });
});

describe('CNAB 400 retorno', () => {
  it('Bradesco: liquidação, entrada e baixa com valores em centavos', () => {
    const e = lerRetorno400(fixture('cnab400/retorno-bradesco.ret'));
    expect(e.map((x) => [x.tipo, x.ref.nossoNumero, x.valorPagoCentavos])).toEqual([
      ['paga', '2001', 35777],
      ['registrada', '2002', undefined],
      ['cancelada', '2003', undefined],
    ]);
    expect(e[0]).toMatchObject({
      provedor: 'cnab400',
      ref: { seuNumero: '2026120001' },
      valorTituloCentavos: 35075,
      jurosMultaCentavos: 702,
      tarifaCentavos: 250,
      dataOcorrencia: '2026-12-08',
      dataCredito: '2026-12-09',
    });
  });

  it('Itaú: liquidação normal, em cartório e rejeição', () => {
    const e = lerRetorno400(fixture('cnab400/retorno-itau.ret'));
    expect(
      e.map((x) => [x.tipo, x.ref.nossoNumero, x.valorPagoCentavos, x.jurosMultaCentavos]),
    ).toEqual([
      ['paga', '3001', 35075, undefined],
      ['paga', '3002', 42230, 1230],
      ['rejeitada', '3003', undefined, undefined],
    ]);
    expect(e[0]!.tarifaCentavos).toBe(180);
  });

  it('recusa arquivo inválido e banco sem layout', () => {
    expect(() => lerRetorno400(gerarRemessa400(itens, opcoes('itau')).conteudo)).toThrow(
      /não é um retorno/,
    );
    const ret = fixture('cnab400/retorno-itau.ret');
    expect(() => lerRetorno400(ret.slice(0, 76) + '104' + ret.slice(79))).toThrow(/não suportado/);
  });

  it('mapa de ocorrências', () => {
    expect(tipoOcorrencia400('bradesco', '14')).toBe('vencimento_alterado');
    expect(tipoOcorrencia400('bradesco', '15')).toBe('paga');
    expect(tipoOcorrencia400('bradesco', '99')).toBe('aviso');
    expect(tipoOcorrencia400('itau', '09')).toBe('cancelada');
    expect(tipoOcorrencia400('itau', '10')).toBe('aviso');
  });
});

describe('adaptadores cnab240/cnab400', () => {
  it('registro local exige nosso número; consulta e cancelamento seguem por arquivo', async () => {
    for (const p of [criarProvedorCnab240(), criarProvedorCnab400()]) {
      expect(p.capacidades).toMatchObject({ api: false, cnab: true });
      expect((await p.testarConexao({ campos: {} })).ok).toBe(true);
      expect(await p.registrarCobranca({ campos: {} }, itens[0]!)).toEqual({ nossoNumero: '1001' });
      await expect(p.registrarCobranca({ campos: {} }, cobrancaExemplo)).rejects.toMatchObject({
        codigo: 'entrada_invalida',
      });
      await expect(p.consultarCobranca({ campos: {} }, { nossoNumero: '1' })).rejects.toMatchObject(
        { codigo: 'nao_suportado' },
      );
      expect(await p.cancelarCobranca({ campos: {} }, { nossoNumero: '1' })).toMatchObject({
        ok: false,
        codigo: 'nao_suportado',
      });
    }
    expect(criarProvedorCnab240().lerRetorno!(fixture('cnab240/retorno-sicoob.ret'))).toHaveLength(
      4,
    );
    expect(criarProvedorCnab400().gerarRemessa!(itens, opcoes('itau')).nomeArquivo).toContain(
      'CNAB400',
    );
  });
});
