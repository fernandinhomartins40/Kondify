import { describe, expect, it } from 'vitest';
import { emailsSindico } from '../emails/index.js';
import {
  SuperAssinaturaAlterarEntrada,
  SuperPlanoEntrada,
  SuperPrecoClienteEntrada,
} from './index.js';

const motivo = 'Ajuste combinado';
const chave = '01a23377-e6c1-7e68-a980-0e57104fb569';

describe('validações do painel do dono', () => {
  it('plano: recusa preço zero', () => {
    const base = { diasTeste: 30, diasTolerancia: 15, motivo };
    expect(
      SuperPlanoEntrada.safeParse({ ...base, precoBaseCentavos: 0, precoPorUnidadeCentavos: 0 })
        .success,
    ).toBe(false);
    expect(
      SuperPlanoEntrada.safeParse({ ...base, precoBaseCentavos: 0, precoPorUnidadeCentavos: 150 })
        .success,
    ).toBe(true);
  });

  it('preço do cliente: valor fixo ou desconto, nunca os dois nem nenhum', () => {
    const base = { validoAte: null, motivo };
    expect(SuperPrecoClienteEntrada.safeParse({ ...base, valorMensalCentavos: 9900 }).success).toBe(
      true,
    );
    expect(SuperPrecoClienteEntrada.safeParse({ ...base, descontoPercentual: 10 }).success).toBe(
      true,
    );
    expect(SuperPrecoClienteEntrada.safeParse(base).success).toBe(false);
    expect(
      SuperPrecoClienteEntrada.safeParse({
        ...base,
        valorMensalCentavos: 9900,
        descontoPercentual: 10,
      }).success,
    ).toBe(false);
  });

  it('alterar assinatura: exige forma ou vencimento', () => {
    expect(SuperAssinaturaAlterarEntrada.safeParse({ motivo, chave }).success).toBe(false);
    expect(
      SuperAssinaturaAlterarEntrada.safeParse({ motivo, chave, formaPagamento: 'pix' }).success,
    ).toBe(true);
  });
});

describe('e-mails do síndico sem prazo', () => {
  const base = { appUrl: 'https://www.kondify.com.br', nome: 'Ana', condominio: 'Residencial' };
  it('boas-vindas sem data de fim do teste e liberação sem prazo', () => {
    expect(emailsSindico.boasVindas({ ...base, testeAte: null }).texto).toContain(
      'O período de teste começou',
    );
    expect(emailsSindico.liberacaoConcedida({ ...base, ate: null }).texto).toContain('sem prazo');
  });
});
