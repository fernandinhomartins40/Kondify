/**
 * Atalhos dos testes de assembleia no Jardim (8 unidades de 0,125).
 *
 * Proprietários: Marta (A102, em dia), Júlia (A201, em atraso) e Lucas (A202, em atraso).
 * Pedro é inquilino da A202. Carlos é síndico e não tem unidade no Jardim.
 */
import { eq, inArray } from 'drizzle-orm';
import { expect } from 'vitest';
import { comCondominio, schema, type Transacao } from '@kondify/db';
import { idFixo } from '@kondify/db/seed';
import type { NomeRota } from '@kondify/shared/api';
import type { OpcoesApp } from '../src/app.js';
import type { SaidaHandler } from '../src/http/registrar.js';
import { ID, ativarTotp, criarAmbiente, sessaoDe, type Ambiente, type Chamada } from './ajuda.js';

export const A101 = idFixo('unidade:jardim:0:101');
export const A102 = idFixo('unidade:jardim:0:102');
export const A201 = idFixo('unidade:jardim:0:201');
export const A202 = idFixo('unidade:jardim:0:202');
export const AURORA_11 = idFixo('unidade:aurora:-:11');

export const INICIO = '2026-12-01T19:00:00-03:00';
const PESSOAS = ['carlos', 'marta', 'julia', 'pedro', 'lucas', 'beatriz'] as const;
export type Pessoa = (typeof PESSOAS)[number];

export type Assembleia = SaidaHandler<'assembleiaObter'>;

export const edital = (extra: Record<string, unknown> = {}) => ({
  tipo: 'AGE',
  titulo: 'Pintura da fachada',
  dataHora: INICIO,
  modalidade: 'virtual',
  pauta: [{ titulo: 'Aprovar a pintura', quorum: 'maioria_simples' }],
  confirmouRequisitosLegais: true,
  ...extra,
});

export async function criarAssembleias(opcoes: Partial<OpcoesApp> = {}) {
  const amb: Ambiente = await criarAmbiente({ rateLimit: false, ...opcoes });
  for (const id of [ID.carlos, ID.marta, ID.beatriz]) await ativarTotp(amb, id);
  const noJardim = <T>(fn: (tx: Transacao) => Promise<T>) =>
    comCondominio(amb.banco.db, { condominioId: ID.jardim, usuarioId: null }, fn);
  await noJardim((tx) =>
    tx.insert(schema.membros).values({
      condominioId: ID.jardim,
      usuarioId: ID.lucas,
      papel: 'morador',
      unidadeId: A202,
      subtipo: 'proprietario',
    }),
  );

  const entrar = async () =>
    Object.fromEntries(
      await Promise.all(
        PESSOAS.map(async (p) => [
          p,
          await sessaoDe(
            amb,
            ID[p],
            ['carlos', 'marta', 'beatriz'].includes(p)
              ? { doisFatores: true, reautenticado: true }
              : {},
          ),
        ]),
      ),
    ) as Record<Pessoa, string>;
  let sessoes = await entrar();

  const chamar = (nome: NomeRota, quem: Pessoa, c: Chamada = {}) =>
    amb.chamar(nome, { cookie: sessoes[quem], condominio: ID.jardim, ...c });

  const t = {
    amb,
    chamar,
    noJardim,
    cookie: (quem: Pessoa) => sessoes[quem],
    /** Chama e exige sucesso. */
    async ok<N extends NomeRota>(nome: N, quem: Pessoa, c: Chamada = {}) {
      const r = await chamar(nome, quem, c);
      expect(r.statusCode, `${nome}: ${r.body}`).toBe(200);
      return r.json() as SaidaHandler<N>;
    },
    /** Muda a hora e renova as sessões. */
    async irPara(quando: string) {
      amb.relogio.definir(quando);
      sessoes = await entrar();
    },
    configurarVoto: (voto: Record<string, unknown>) =>
      noJardim((tx) =>
        tx
          .update(schema.condominios)
          .set({ configuracoes: { voto } })
          .where(eq(schema.condominios.id, ID.jardim)),
      ),
    /** Quita todas as cobranças das unidades. */
    quitar: (...unidadeIds: string[]) =>
      noJardim((tx) =>
        tx
          .update(schema.cobrancas)
          .set({ status: 'paga' })
          .where(inArray(schema.cobrancas.unidadeId, unidadeIds)),
      ),
    /** Cria e convoca em 20/11, e abre a sessão no horário. */
    async sessaoAberta(extra: Record<string, unknown> = {}): Promise<Assembleia> {
      await t.irPara('2026-11-20T12:00:00-03:00');
      const a = await t.ok('assembleiaCriar', 'carlos', { corpo: edital(extra) });
      await t.ok('assembleiaConvocar', 'carlos', { params: { id: a.id } });
      await t.irPara(INICIO);
      return t.ok('assembleiaAbrir', 'carlos', { params: { id: a.id } });
    },
    abrirItem: (a: Assembleia, n = 0) =>
      t.ok('assembleiaItemAbrir', 'carlos', { params: { id: a.id, itemId: a.itens[n]!.id } }),
    encerrarItem: (a: Assembleia, n = 0) =>
      t.ok('assembleiaItemEncerrar', 'carlos', { params: { id: a.id, itemId: a.itens[n]!.id } }),
    votar: (a: Assembleia, quem: Pessoa, unidadeId: string, opcao: string, n = 0) =>
      chamar('assembleiaVotar', quem, {
        params: { id: a.id, itemId: a.itens[n]!.id },
        corpo: { unidadeId, opcao },
      }),
    /** Sobe um arquivo de verdade pela API. */
    async enviarPdf(quem: Pessoa, conteudo = '%PDF-1.4 teste') {
      const limite = 'limite';
      const r = await amb.app.inject({
        method: 'POST',
        url: '/api/arquivos',
        headers: {
          cookie: sessoes[quem],
          'x-condominio': ID.jardim,
          'x-requested-with': 'kondify',
          'content-type': `multipart/form-data; boundary=${limite}`,
        },
        payload: `--${limite}\r\nContent-Disposition: form-data; name="arquivo"; filename="p.pdf"\r\nContent-Type: application/pdf\r\n\r\n${conteudo}\r\n--${limite}--\r\n`,
      });
      expect(r.statusCode, r.body).toBe(200);
      return (r.json() as { id: string }).id;
    },
  };
  return t;
}

export type Teste = Awaited<ReturnType<typeof criarAssembleias>>;
