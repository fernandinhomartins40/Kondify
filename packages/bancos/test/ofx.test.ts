import { describe, expect, it } from 'vitest';
import { dataOfx, lerOfx, LIMITE_OFX_BYTES, valorOfx } from '../src/ofx.js';
import { fixture, fixtureBytes } from './apoio.js';

describe('OFX', () => {
  it('lê extrato SGML (OFX 1.x, windows-1252) com valores em centavos', () => {
    const e = lerOfx(fixtureBytes('ofx/extrato-sgml.ofx'));
    expect(e).toMatchObject({
      banco: '0756',
      agencia: '3001',
      conta: '123456-7',
      moeda: 'BRL',
      inicio: '2026-12-01',
      fim: '2026-12-10',
      saldoCentavos: 1023456,
      saldoEm: '2026-12-10',
    });
    expect(e.transacoes.map((t) => [t.tipo, t.data, t.valorCentavos, t.idTransacao])).toEqual([
      ['CREDIT', '2026-12-08', 35777, '202612080001'],
      ['DEBIT', '2026-12-09', -125000, '202612090002'],
      ['FEE', '2026-12-10', -250, '202612100003'],
    ]);
    expect(e.transacoes[0]).toMatchObject({
      documento: '1001',
      descricao: 'LIQUIDACAO BOLETO 1001',
    });
    expect(e.transacoes[1]!.descricao).toBe('PAG FORNECEDOR - ELEVADORES SÃO JOÃO & CIA');
    expect(new Set(e.transacoes.map((t) => t.idDeduplicacao)).size).toBe(3);
    expect(lerOfx(fixtureBytes('ofx/extrato-sgml.ofx')).transacoes[0]!.idDeduplicacao).toBe(
      e.transacoes[0]!.idDeduplicacao,
    );
  });

  it('lê extrato XML (OFX 2.x)', () => {
    const e = lerOfx(fixture('ofx/extrato-xml.ofx'));
    expect(e).toMatchObject({
      banco: '748',
      conta: '98765-4',
      saldoCentavos: -1530,
      inicio: '2026-12-01',
      fim: '2026-12-31',
    });
    expect(e.transacoes.map((t) => [t.descricao, t.valorCentavos])).toEqual([
      ['PIX RECEBIDO', 41000],
      ['AJUSTE', -1],
    ]);
    expect(lerOfx(Buffer.from(fixture('ofx/extrato-xml.ofx'))).transacoes).toHaveLength(2);
  });

  it('extrato mínimo sem lista, conta ou saldo', () => {
    expect(lerOfx('<OFX><CCSTMTRS><CURDEF>BRL</CURDEF></CCSTMTRS></OFX>')).toEqual({
      moeda: 'BRL',
      transacoes: [],
    });
    const semFitid = lerOfx(
      '<OFX><STMTRS><BANKTRANLIST><STMTTRN><DTPOSTED>20261201<TRNAMT>1</STMTTRN></BANKTRANLIST></STMTRS></OFX>',
    );
    expect(semFitid.transacoes[0]).toMatchObject({
      idTransacao: '',
      tipo: 'OTHER',
      valorCentavos: 100,
      descricao: '',
    });
  });

  it('recusa arquivo inválido, grande demais ou transação malformada', () => {
    expect(() => lerOfx('não é ofx')).toThrow(/não é um extrato OFX/);
    expect(() => lerOfx('<OFX><SIGNONMSGSRSV1></SIGNONMSGSRSV1></OFX>')).toThrow(/STMTRS/);
    expect(() => lerOfx(new Uint8Array(LIMITE_OFX_BYTES + 1))).toThrow(/grande demais/);
    expect(() =>
      lerOfx(
        '<OFX><STMTRS><BANKTRANLIST><STMTTRN><DTPOSTED>2026<TRNAMT>1</STMTTRN></BANKTRANLIST></STMTRS></OFX>',
      ),
    ).toThrow(/Transação 1/);
    expect(() =>
      lerOfx(
        '<OFX><STMTRS><BANKTRANLIST><STMTTRN><DTPOSTED>20261201<TRNAMT>1.234</STMTTRN></BANKTRANLIST></STMTRS></OFX>',
      ),
    ).toThrow(/Transação 1/);
  });

  it('não expande entidades nem DTD (sem XXE)', () => {
    const xxe =
      '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><OFX><STMTRS><BANKTRANLIST><STMTTRN><DTPOSTED>20261201</DTPOSTED><TRNAMT>1.00</TRNAMT><MEMO>&e;</MEMO></STMTTRN></BANKTRANLIST></STMTRS></OFX>';
    expect(lerOfx(xxe).transacoes[0]!.descricao).toBe('&e;');
  });

  it('recusa aninhamento sem fim e comentário sem fechamento em tempo linear', () => {
    const enche = (t: string) => t.repeat(Math.floor((LIMITE_OFX_BYTES - 100) / t.length));
    for (const corpo of [enche('<A>'), enche('<!--'), `<!-- ok -->${enche('<!--')}`]) {
      const inicio = performance.now();
      expect(() => lerOfx(`<OFX>${corpo.slice(0, LIMITE_OFX_BYTES - 100)}`)).toThrow(/malformado/);
      // Folga grande: o algoritmo quadrático leva muitos minutos com 5 MB.
      expect(performance.now() - inicio).toBeLessThan(2000);
    }
  });

  it('aceita 50 níveis, recusa 51 e ignora comentários fechados', () => {
    const niveis = (n: number) =>
      `<OFX><STMTRS><CURDEF>BRL</CURDEF></STMTRS>${'<A>'.repeat(n - 1)}`;
    expect(lerOfx(niveis(50)).moeda).toBe('BRL');
    expect(() => lerOfx(niveis(51))).toThrow(/malformado/);
    expect(
      lerOfx('<OFX><!-- a --><STMTRS><!----><CURDEF>BRL<!-- <X> --></STMTRS></OFX>').moeda,
    ).toBe('BRL');
  });

  it('datas e valores', () => {
    expect(dataOfx('20260230')).toBeUndefined();
    expect(dataOfx(undefined)).toBeUndefined();
    expect(valorOfx('-50.000')).toBe(-5000);
    expect(valorOfx('+10')).toBe(1000);
    expect(valorOfx(undefined)).toBeNull();
  });
});
