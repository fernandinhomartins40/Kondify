/**
 * Isolamento entre condomínios (PRD §14.3, §19 item 1), GERADO a partir de `rotasDeCondominio()`:
 * para TODA rota de membro, um usuário do condomínio A (com 2FA confirmado e reautenticado, para
 * que só o condomínio possa falhar) que manda `X-Condominio` do condomínio B recebe 403
 * `condominio_invalido`. O controle positivo (mesmo pedido com o condomínio A) nunca recebe
 * `condominio_invalido`. Rotas implementadas também são conferidas com dados reais (RLS).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comCondominio, schema } from '@kondify/db';
import { rotasDeCondominio, type NomeRota } from '@kondify/shared/api';
import { ID, UUID_X, ativarTotp, criarAmbiente, sessaoDe, type Ambiente } from './ajuda.js';

let amb: Ambiente;
/** Marta: conselheira e moradora só do Jardim. Beatriz: síndica só do Aurora. */
let cookieMarta: string;
let cookieBeatriz: string;

beforeAll(async () => {
  amb = await criarAmbiente({ rateLimit: false });
  await ativarTotp(amb, ID.marta);
  await ativarTotp(amb, ID.beatriz);
  cookieMarta = await sessaoDe(amb, ID.marta, { doisFatores: true, reautenticado: true });
  cookieBeatriz = await sessaoDe(amb, ID.beatriz, { doisFatores: true, reautenticado: true });
});
afterAll(async () => {
  await amb.fechar();
});

function paramsDe(caminho: string): Record<string, string> {
  const valores: Record<string, string> = {
    mes: '2026-11',
    provedor: 'simulado',
    tipo: 'unidades',
  };
  return Object.fromEntries(
    [...caminho.matchAll(/:([a-zA-Z]+)/g)].map((m) => [m[1]!, valores[m[1]!] ?? UUID_X]),
  );
}

const rotas = rotasDeCondominio();

describe('isolamento por rota (gerado de rotasDeCondominio)', () => {
  it('cobre todas as rotas de membro do registro', () => {
    expect(rotas.length).toBeGreaterThan(100);
  });

  it.each(rotas.map((r) => [r.nome, r] as const))('%s', async (nome, def) => {
    const params = paramsDe(def.caminho);
    for (const [cookie, alheio, proprio] of [
      [cookieMarta, ID.aurora, ID.jardim],
      [cookieBeatriz, ID.jardim, ID.aurora],
    ] as const) {
      const r = await amb.chamar(nome as NomeRota, {
        cookie,
        condominio: alheio,
        params,
        corpo: {},
      });
      expect(r.statusCode, `${nome} com condomínio alheio`).toBe(403);
      expect(r.json().codigo, nome).toBe('condominio_invalido');
      const controle = await amb.chamar(nome as NomeRota, {
        cookie,
        condominio: proprio,
        params,
        corpo: {},
      });
      expect(controle.statusCode, nome).not.toBe(500);
      if (controle.headers['content-type']?.toString().includes('json'))
        expect(controle.json().codigo, nome).not.toBe('condominio_invalido');
    }
  });

  it('sem X-Condominio ou com valor inválido: 403', async () => {
    const semCab = await amb.chamar('arquivoBaixar', {
      cookie: cookieMarta,
      params: { id: UUID_X },
    });
    expect(semCab.json().codigo).toBe('condominio_invalido');
    const lixo = await amb.chamar('arquivoBaixar', {
      cookie: cookieMarta,
      condominio: "' or 1=1 --",
      params: { id: UUID_X },
    });
    expect(lixo.json().codigo).toBe('condominio_invalido');
  });

  it('sem sessão: 401 antes de qualquer verificação de condomínio', async () => {
    for (const def of rotas.slice(0, 20)) {
      const r = await amb.chamar(def.nome, {
        condominio: ID.jardim,
        params: paramsDe(def.caminho),
        corpo: {},
      });
      expect(r.statusCode, def.nome).toBe(401);
    }
  });
});

describe('RLS: recurso de outro condomínio pelo id', () => {
  it('arquivo do Aurora não existe para quem está no Jardim, mesmo com o id certo', async () => {
    const [a] = await comCondominio(
      amb.banco.db,
      { condominioId: ID.aurora, usuarioId: ID.beatriz },
      (tx) =>
        tx
          .insert(schema.arquivos)
          .values({
            condominioId: ID.aurora,
            nomeOriginal: 'ata.pdf',
            caminho: `${ID.aurora}/3f0c7a8e-2b1d-4c5e-9f00-0123456789aa.pdf`,
            tipoMime: 'application/pdf',
            tamanho: 10,
            sha256: 'x',
            enviadoPor: ID.beatriz,
          })
          .returning(),
    );
    const r = await amb.chamar('arquivoBaixar', {
      cookie: cookieMarta,
      condominio: ID.jardim,
      params: { id: a!.id },
    });
    expect(r.statusCode).toBe(404);
  });
});
