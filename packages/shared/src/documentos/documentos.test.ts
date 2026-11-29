import { describe, expect, it } from 'vitest';
import {
  cnpjValido,
  cpfValido,
  formatarCnpj,
  mascararCpf,
  mascararTelefone,
  somenteDigitos,
} from './documentos.js';

describe('CPF e CNPJ', () => {
  it('valida CPF', () => {
    expect(cpfValido('529.982.247-25')).toBe(true);
    expect(cpfValido('529.982.247-24')).toBe(false);
    expect(cpfValido('111.111.111-11')).toBe(false);
    expect(cpfValido('123')).toBe(false);
    expect(cpfValido('52998224735')).toBe(false);
  });
  it('valida CNPJ', () => {
    expect(cnpjValido('11.222.333/0001-81')).toBe(true);
    expect(cnpjValido('11.222.333/0001-80')).toBe(false);
    expect(cnpjValido('11.222.333/0001-91')).toBe(false);
    expect(cnpjValido('00.000.000/0000-00')).toBe(false);
    expect(cnpjValido('123')).toBe(false);
    expect(cnpjValido('11.222.333/0001-72')).toBe(false);
    expect(cnpjValido('11444777000161')).toBe(true);
  });
  it('máscaras e formatação', () => {
    expect(somenteDigitos('a1b2')).toBe('12');
    expect(mascararCpf('52998224725')).toBe('***.982.247-**');
    expect(mascararCpf('1')).toBe('***.***.***-**');
    expect(formatarCnpj('11222333000181')).toBe('11.222.333/0001-81');
    expect(formatarCnpj('123')).toBe('123');
    expect(mascararTelefone('(11) 98765-4321')).toBe('(11) 9****-4321');
    expect(mascararTelefone('123')).toBe('****');
  });
});
