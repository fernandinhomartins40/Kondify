/**
 * Gerado para TODAS as rotas /super (A14): recusam visitante, usuário comum, síndico e superadmin
 * sem 2FA; as marcadas pedem reautenticação. Roda antes do handler, então vale também para 501.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { comPlataforma, schema } from '@kondify/db';
import { listarRotas } from '@kondify/shared/api';
import { ID, UUID_X, ativarTotp, criarAmbiente, sessaoDe, type Ambiente } from './ajuda.js';

let amb: Ambiente;
let quem: Record<string, string | undefined>;
let superSemReauth: string;

beforeAll(async () => {
  amb = await criarAmbiente({ rateLimit: false });
  await ativarTotp(amb, ID.carlos);
  await comPlataforma(amb.banco.db, (tx) =>
    tx
      .update(schema.usuarios)
      .set({ papelPlataforma: 'superadmin' })
      .where(eq(schema.usuarios.id, ID.antonio)),
  );
  quem = {
    visitante: undefined,
    // Lucas é morador: sem papel na plataforma.
    usuario: await sessaoDe(amb, ID.lucas),
    sindico: await sessaoDe(amb, ID.carlos, { doisFatores: true, reautenticado: true }),
    // Superadmin sem TOTP ativo: o painel exige 2FA.
    superSem2fa: await sessaoDe(amb, ID.antonio, { reautenticado: true }),
  };
  await ativarTotp(amb, ID.super);
  superSemReauth = await sessaoDe(amb, ID.super, { doisFatores: true });
});
afterAll(() => amb.fechar());

const rotas = listarRotas().filter((r) => r.caminho.startsWith('/super'));
const params = { id: UUID_X, precoId: UUID_X, modelo: 'boas_vindas' };

describe('guardas do /super', () => {
  it('há rotas de todas as partes do painel', () => {
    expect(rotas.length).toBeGreaterThanOrEqual(45);
  });

  for (const r of rotas)
    it(`${r.nome} recusa quem não é superadmin com 2FA`, async () => {
      const esperado = { visitante: 401, usuario: 403, sindico: 403, superSem2fa: 403 };
      for (const [papel, cookie] of Object.entries(quem)) {
        const res = await amb.chamar(r.nome, { ...(cookie && { cookie }), params, corpo: {} });
        expect(res.statusCode, `${r.nome} ${papel}`).toBe(esperado[papel as keyof typeof esperado]);
      }
      if (r.guarda.tipo === 'superadmin' && r.guarda.reautenticacao) {
        const res = await amb.chamar(r.nome, { cookie: superSemReauth, params, corpo: {} });
        expect(res.json().codigo, r.nome).toBe('reautenticar');
      }
    });

  it('as ações críticas do painel pedem reautenticação', () => {
    const criticas = [
      'superAdminPromover',
      'superAdminRemover',
      'superClienteCriar',
      'superAcesso',
      'superPiloto',
      'superStatus',
      'superPlanoCriar',
      'superPrecoCliente',
      'superPrecoClienteRevogar',
      'superAssinaturaCriar',
      'superAssinaturaAlterar',
      'superFaturaAcao',
      'superUsuarioAcao',
      'superComunicadoEnviar',
      'superJobReprocessar',
    ];
    for (const nome of criticas) {
      const r = rotas.find((x) => x.nome === nome)!;
      expect(r.guarda.tipo === 'superadmin' && r.guarda.reautenticacao, nome).toBe(true);
    }
  });
});
