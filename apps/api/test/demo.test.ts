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

describe('limites das contas compartilhadas (D58)', () => {
  it('recusa trocar a senha, excluir a conta e criar condomínio; o 2FA continua liberado', async () => {
    const id = conta('sindico2');
    const cookie = await sessaoDe(amb, id, { reautenticado: true });
    const senha = await amb.chamar('meAtualizar', {
      cookie,
      corpo: { senhaAtual: 'Kondify@Demo2026', novaSenha: 'outra frase de senha 2026' },
    });
    expect(senha.statusCode).toBe(403);
    expect(senha.json().erro).toContain('conta de demonstração');
    const excluir = await amb.chamar('meExcluir', {
      cookie,
      corpo: { senha: 'Kondify@Demo2026', confirmacao: 'EXCLUIR' },
    });
    expect(excluir.statusCode).toBe(403);
    expect((await amb.chamar('me2faIniciar', { cookie })).statusCode).toBe(200);
    await ativarTotp(amb, id);
    const com2fa = await sessaoDe(amb, id, { doisFatores: true });
    const criar = await amb.chamar('condominioCriar', {
      cookie: com2fa,
      corpo: {
        cnpj: '11.444.777/0001-61',
        razaoSocial: 'Condomínio Novo',
        nomeFantasia: 'Residencial Novo',
        tipo: 'residencial',
        endereco: {
          cep: '01000-000',
          logradouro: 'Rua Fictícia',
          numero: '1',
          bairro: 'Centro',
          cidade: 'São Paulo',
          uf: 'SP',
        },
        diaVencimento: 10,
        confirmouRequisitosAssembleia: true,
      },
    });
    expect([criar.statusCode, criar.json().erro]).toEqual([
      403,
      'Na conta de demonstração não é possível criar um condomínio.',
    ]);
  });
});
