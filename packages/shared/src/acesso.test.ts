import { describe, expect, it } from 'vitest';
import { decidirAcesso, type EntradaAcesso } from './dominio.js';

const base: EntradaAcesso = {
  status: 'ativa',
  pilotoAte: null,
  proximoVencimento: '2026-11-10',
  acessoManual: null,
  acessoManualAte: null,
};
const d = (e: Partial<EntradaAcesso>, hoje: string, tol = 15) =>
  decidirAcesso({ ...base, ...e }, hoje, tol);

describe('regra única de acesso', () => {
  it('ativa: vale até o vencimento mais a tolerância, nos limites exatos', () => {
    expect(d({}, '2026-11-25')).toEqual({ escrita: true, motivo: 'em_dia' });
    expect(d({}, '2026-11-26')).toEqual({ escrita: false, motivo: 'vencida' });
    expect(d({}, '2026-11-10', 0).escrita).toBe(true);
    expect(d({}, '2026-11-11', 0).escrita).toBe(false);
    expect(d({ proximoVencimento: null }, '2030-01-01').escrita).toBe(true);
  });

  it('piloto usa o fim do teste', () => {
    expect(d({ status: 'piloto', pilotoAte: '2026-11-30' }, '2026-12-15').escrita).toBe(true);
    expect(d({ status: 'piloto', pilotoAte: '2026-11-30' }, '2026-12-16').escrita).toBe(false);
  });

  it('situações que limitam', () => {
    for (const status of ['inadimplente', 'suspensa', 'cancelada'])
      expect(d({ status }, '2026-11-11')).toEqual({ escrita: false, motivo: 'situacao' });
  });

  it('liberação manual vigente vence a falta de pagamento e acaba sozinha', () => {
    const lib = { status: 'suspensa', acessoManual: 'liberado', acessoManualAte: '2026-12-01' };
    expect(d(lib, '2026-12-01')).toEqual({ escrita: true, motivo: 'liberacao_manual' });
    expect(d(lib, '2026-12-02')).toEqual({ escrita: false, motivo: 'situacao' });
    expect(d({ ...lib, acessoManualAte: null }, '2099-01-01').motivo).toBe('liberacao_manual');
    // Vencida a liberação, quem estava em dia continua em dia.
    expect(d({ acessoManual: 'liberado', acessoManualAte: '2026-11-01' }, '2026-11-20').motivo).toBe(
      'em_dia',
    );
  });

  it('bloqueio manual vence tudo', () => {
    expect(d({ acessoManual: 'bloqueado' }, '2026-11-11')).toEqual({
      escrita: false,
      motivo: 'bloqueio_manual',
    });
    expect(d({ acessoManual: 'bloqueado', acessoManualAte: '2099-01-01' }, '2026-11-11').escrita).toBe(
      false,
    );
  });
});
