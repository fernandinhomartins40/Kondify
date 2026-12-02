/**
 * Ambiente de demonstração (docs/TESTES.md): as contas entram com a senha documentada e todas as
 * leituras sem parâmetro respondem sem erro sobre os dados gerados.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { idFixo, semearDemo } from '@kondify/db/seed';
import { ROTAS, type NomeRota } from '@kondify/shared/api';
import { ativarTotp, criarAmbiente, ipNovo, sessaoDe, type Ambiente } from './ajuda.js';

let amb: Ambiente;
const SERENA = idFixo('demo:condominio:serena');
const conta = (chave: string) => idFixo(`demo:usuario:${chave}`);

beforeAll(async () => {
  amb = await criarAmbiente();
  await semearDemo(amb.banco.db, { agora: amb.relogio.agora() });
}, 120_000);
afterAll(() => amb.fechar());

const leituras = (Object.keys(ROTAS) as NomeRota[]).filter(
  (n) => ROTAS[n].metodo === 'GET' && !ROTAS[n].caminho.includes(':'),
);

describe('ambiente de demonstração na API', () => {
  it('entra com a senha documentada', async () => {
    const r = await amb.chamar('authEntrar', {
      corpo: { email: 'demo.a101@kondify.test', senha: 'Kondify@Demo2026' },
      ip: ipNovo(),
    });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ etapa: 'ok' });
  });

  it.each([
    ['sindico', true],
    ['porteiro', false],
    ['serena:A-203', false],
  ])(
    '%s: nenhuma leitura sem parâmetro falha',
    async (chave, com2fa) => {
      if (com2fa) await ativarTotp(amb, conta(chave));
      const cookie = await sessaoDe(amb, conta(chave), {
        doisFatores: com2fa,
        reautenticado: true,
      });
      const falhas: string[] = [];
      for (const nome of leituras) {
        const r = await amb.chamar(nome, { cookie, condominio: SERENA });
        if (r.statusCode >= 500 || r.statusCode === 400)
          falhas.push(`${nome} ${r.statusCode} ${r.body.slice(0, 200)}`);
      }
      expect(falhas).toEqual([]);
    },
    120_000,
  );
});
