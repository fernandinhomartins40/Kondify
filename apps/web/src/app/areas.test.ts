import { describe, expect, it } from 'vitest';
import { COND_A, COND_B, criarMe, membro } from '../test/utilitarios';
import {
  condominioEfetivo,
  condominiosDoUsuario,
  destinoSeguro,
  papeisNoCondominio,
  precisaDe2fa,
  rotaInicial,
} from './areas';

const sindicoEMorador = criarMe({
  membros: [
    membro(COND_A, 'Jardim das Flores', 'sindico'),
    membro(COND_B, 'Edifício Aurora', 'morador'),
    membro(COND_A, 'Jardim das Flores', 'morador'),
  ],
});

describe('rota inicial por papel', () => {
  it('gestão tem prioridade; depois portaria, morador, prestador', () => {
    expect(rotaInicial(sindicoEMorador, COND_A)).toBe('/gestao');
    expect(rotaInicial(sindicoEMorador, COND_B)).toBe('/m');
    expect(rotaInicial(criarMe({ membros: [membro(COND_A, 'X', 'porteiro')] }), COND_A)).toBe(
      '/portaria',
    );
    expect(rotaInicial(criarMe({ membros: [membro(COND_A, 'X', 'contador')] }), null)).toBe(
      '/gestao',
    );
    expect(rotaInicial(criarMe({ membros: [], ehPrestador: true }), null)).toBe('/p');
    expect(rotaInicial(criarMe({ membros: [] }), null)).toBe('/sem-condominio');
  });

  it('superadmin vai para /super no site; sessão parcial volta ao código', () => {
    expect(rotaInicial(criarMe({ membros: [], papelPlataforma: 'superadmin' }), null)).toBe(
      '/super',
    );
    expect(rotaInicial(criarMe({ sessaoVerificada: false }), COND_A)).toBe('/entrar?etapa=totp');
  });

  it('condomínio armazenado que não é mais do usuário cai no primeiro', () => {
    expect(condominioEfetivo(sindicoEMorador, COND_B)).toBe(COND_B);
    expect(condominioEfetivo(sindicoEMorador, '99999999-9999-4999-8999-999999999999')).toBe(COND_A);
    expect(condominioEfetivo(criarMe({ membros: [] }), COND_A)).toBeNull();
  });

  it('lista condomínios distintos e papéis do ativo', () => {
    expect(condominiosDoUsuario(sindicoEMorador)).toEqual([
      { id: COND_A, nome: 'Jardim das Flores' },
      { id: COND_B, nome: 'Edifício Aurora' },
    ]);
    expect(papeisNoCondominio(sindicoEMorador, COND_A)).toEqual(['sindico', 'morador']);
    expect(papeisNoCondominio(sindicoEMorador, null)).toEqual([]);
  });

  it('2FA exigido para gestão sem TOTP ativo (D7), não para morador', () => {
    const semTotp = criarMe({ totpAtivo: false });
    expect(precisaDe2fa(semTotp, ['sindico'])).toBe(true);
    expect(precisaDe2fa(semTotp, ['morador'])).toBe(false);
    expect(precisaDe2fa(criarMe(), ['contador'])).toBe(false);
  });
});

describe('destinoSeguro (?voltar=)', () => {
  it('aceita só caminho interno', () => {
    expect(destinoSeguro('/gestao/unidades?x=1')).toBe('/gestao/unidades?x=1');
    expect(destinoSeguro('//evil.com')).toBeNull();
    expect(destinoSeguro('/\\evil.com')).toBeNull();
    expect(destinoSeguro('https://evil.com')).toBeNull();
    expect(destinoSeguro('/a\nb')).toBeNull();
    expect(destinoSeguro(null)).toBeNull();
  });
});
