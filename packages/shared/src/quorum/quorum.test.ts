import { describe, expect, it } from 'vitest';
import { apurar, motivoBloqueioVoto, pesoDaUnidade, podeReceberProcuracao } from './quorum.js';

describe('quem vota (PRD §9.3)', () => {
  const b = { temProcuracao: false, inadimplente: false, bloquearInadimplente: true };
  it('proprietário vota; inquilino só com procuração; inadimplente bloqueado se configurado', () => {
    expect(motivoBloqueioVoto({ ...b, subtipo: 'proprietario' })).toBeNull();
    expect(motivoBloqueioVoto({ ...b, subtipo: 'inquilino' })).toBe('inquilino_sem_procuracao');
    expect(motivoBloqueioVoto({ ...b, subtipo: 'inquilino', temProcuracao: true })).toBeNull();
    expect(motivoBloqueioVoto({ ...b, subtipo: null })).toBe('sem_vinculo');
    expect(motivoBloqueioVoto({ ...b, subtipo: 'proprietario', inadimplente: true })).toBe(
      'inadimplente',
    );
    expect(
      motivoBloqueioVoto({
        ...b,
        subtipo: 'proprietario',
        inadimplente: true,
        bloquearInadimplente: false,
      }),
    ).toBeNull();
  });
  it('limite de procurações e peso', () => {
    expect(podeReceberProcuracao(2, 3)).toBe(true);
    expect(podeReceberProcuracao(3, 3)).toBe(false);
    expect(pesoDaUnidade('0.125000', 'fracao')).toBe(125_000n);
    expect(pesoDaUnidade('0.125000', 'unidade')).toBe(1n);
  });
});

describe('apuração e quórum (casos de referência)', () => {
  // 8 unidades de 0,125 (peso total 1.000.000).
  const v = (opcao: string, n: number, peso = 125_000n) =>
    Array.from({ length: n }, () => ({ peso, opcao }));
  const T = 1_000_000n;

  it('maioria simples dos presentes, abstenção não conta', () => {
    expect(
      apurar([...v('sim', 2), ...v('nao', 1), ...v('abstencao', 3)], 'maioria_simples', T),
    ).toMatchObject({ aprovado: true, abstencoes: 3, votos: 6 });
    expect(apurar([...v('sim', 1), ...v('nao', 1)], 'maioria_simples', T).aprovado).toBe(false);
    expect(apurar(v('abstencao', 2), 'maioria_simples', T)).toMatchObject({
      quorumAtingido: false,
      aprovado: false,
    });
  });

  it('maioria absoluta, dois terços e unanimidade sobre o total do condomínio', () => {
    expect(apurar(v('sim', 4), 'maioria_absoluta', T).aprovado).toBe(false); // 50% não é mais que metade
    expect(apurar(v('sim', 5), 'maioria_absoluta', T).aprovado).toBe(true);
    expect(apurar(v('sim', 5), 'dois_tercos', T).aprovado).toBe(false); // 62,5%
    expect(apurar(v('sim', 6), 'dois_tercos', T).aprovado).toBe(true); // 75%
    expect(apurar(v('sim', 7), 'unanimidade', T).aprovado).toBe(false);
    expect(apurar(v('sim', 8), 'unanimidade', T).aprovado).toBe(true);
    // Por unidade (peso 1 cada, 3 unidades): 2/3 exato atinge.
    expect(apurar(v('sim', 2, 1n), 'dois_tercos', 3n).aprovado).toBe(true);
  });

  it('personalizado em pontos-base', () => {
    expect(apurar(v('sim', 6), 'personalizado', T, 7500).aprovado).toBe(true);
    expect(apurar(v('sim', 5), 'personalizado', T, 7500).aprovado).toBe(false);
    // 20%: o quórum é atingido, mas com mais "não" que "sim" não aprova.
    expect(apurar([...v('sim', 2), ...v('nao', 5)], 'personalizado', T, 2000)).toMatchObject({
      quorumAtingido: true,
      aprovado: false,
    });
    expect(apurar([...v('sim', 2), ...v('nao', 2)], 'personalizado', T, 2000).aprovado).toBe(false);
    expect(apurar([...v('sim', 2), ...v('nao', 1)], 'personalizado', T, 2000).aprovado).toBe(true);
    expect(() => apurar(v('sim', 1), 'personalizado', T)).toThrow('personalizado');
    expect(() => apurar(v('sim', 1), 'personalizado', T, 0)).toThrow('personalizado');
    expect(() => apurar([], 'maioria_simples', 0n)).toThrow('Peso total');
  });
});
