import { describe, expect, it } from 'vitest';
import { exige2fa, PAPEIS_COM_2FA } from './papeis.js';

describe('papéis', () => {
  it('2FA obrigatório só para a gestão (PRD §3)', () => {
    expect(PAPEIS_COM_2FA).toHaveLength(5);
    expect(exige2fa('sindico')).toBe(true);
    expect(exige2fa('contador')).toBe(true);
    expect(exige2fa('morador')).toBe(false);
    expect(exige2fa('porteiro')).toBe(false);
  });
});
