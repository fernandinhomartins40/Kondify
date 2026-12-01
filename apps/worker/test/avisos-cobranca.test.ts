/** Avisos de cobrança disponível e de pagamento que nascem no worker (A13). */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comCondominio, schema } from '@kondify/db';
import { criarBancoTeste, type BancoTeste } from '@kondify/db/teste';
import { idFixo } from '@kondify/db/seed';
import { avisarCobrancas } from '../src/avisosCobranca.js';
import { AGORA } from './apoio.js';

const { cobrancas, jobs, membros } = schema;
const JARDIM = idFixo('condominio:jardim');
const AURORA = idFixo('condominio:aurora');
const COBRANCA = idFixo('cobranca:jardim:2026-11:2');

let b: BancoTeste;
beforeAll(async () => {
  b = await criarBancoTeste({ seed: true });
});
afterAll(() => b.fechar());

const avisos = () => b.db.select().from(jobs).where(eq(jobs.tipo, 'notificacao.enviar'));
const rodar = (condominioId: string, evento: 'emitida' | 'paga') =>
  comCondominio(b.db, { condominioId, usuarioId: null }, (tx) =>
    avisarCobrancas(tx, condominioId, [COBRANCA], evento, AGORA),
  );

describe('avisarCobrancas', () => {
  it('avisa a unidade da cobrança uma vez; outro condomínio e cobrança sem pagamento não geram aviso', async () => {
    await rodar(AURORA, 'emitida');
    await rodar(JARDIM, 'paga');
    expect(await avisos()).toEqual([]);

    await rodar(JARDIM, 'emitida');
    await rodar(JARDIM, 'emitida');
    const lista = await avisos();
    expect(lista.length).toBeGreaterThan(0);
    const [c] = await b.db.select().from(cobrancas).where(eq(cobrancas.id, COBRANCA));
    const daUnidade = await b.db.select().from(membros).where(eq(membros.unidadeId, c!.unidadeId));
    for (const j of lista) {
      expect(j.condominioId).toBe(JARDIM);
      const p = j.payload as Record<string, string>;
      expect(daUnidade.map((m) => m.usuarioId)).toContain(p.usuarioId);
      expect(p).toMatchObject({ titulo: 'Nova cobrança disponível', caminho: '/m/cobrancas' });
      expect(p.corpo).not.toContain('R$');
      expect(p.corpoEmail).toContain('R$');
    }
    expect(new Set(lista.map((j) => j.chaveUnica)).size).toBe(lista.length);

    await b.db
      .update(cobrancas)
      .set({ pagoEm: '2026-11-12', valorPagoCentavos: 112_567, status: 'paga_em_atraso' })
      .where(eq(cobrancas.id, COBRANCA));
    await rodar(JARDIM, 'paga');
    const pagas = (await avisos()).filter((j) => j.chaveUnica!.startsWith('cobranca-paga:'));
    expect(pagas.length).toBe(lista.length);
    expect((pagas[0]!.payload as Record<string, string>).corpoEmail).toContain('R$ 1.125,67');
  });
});
