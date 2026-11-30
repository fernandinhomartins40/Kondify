/** Atalhos dos testes do financeiro no condomínio Jardim do seed. */
import { eq } from 'drizzle-orm';
import { expect } from 'vitest';
import { comCondominio, schema, type Transacao } from '@kondify/db';
import { idFixo } from '@kondify/db/seed';
import type { NomeRota } from '@kondify/shared/api';
import type { SaidaHandler } from '../src/http/registrar.js';
import { ID, ativarTotp, criarAmbiente, sessaoDe, type Ambiente, type Chamada } from './ajuda.js';

export const CONTA = idFixo('conta:jardim:corrente');
export const unidadeId = (bloco: 0 | 1, numero: string) =>
  idFixo(`unidade:jardim:${bloco}:${numero}`);
/** Cobrança de 11/2026 do seed: 0 e 1 pagas; 2 a 7 registradas, vencidas em 10/11. */
export const cobrancaSeed = (i: number) => idFixo(`cobranca:jardim:2026-11:${i}`);

export type Cobranca = SaidaHandler<'cobrancaObter'>;

export async function criarFinanceiro() {
  const amb: Ambiente = await criarAmbiente({ rateLimit: false });
  for (const id of [ID.carlos, ID.marta, ID.rafael]) await ativarTotp(amb, id);
  const entrar = async () => ({
    carlos: await sessaoDe(amb, ID.carlos, { doisFatores: true, reautenticado: true }),
    marta: await sessaoDe(amb, ID.marta, { doisFatores: true, reautenticado: true }),
    rafael: await sessaoDe(amb, ID.rafael, { doisFatores: true }),
    julia: await sessaoDe(amb, ID.julia),
    pedro: await sessaoDe(amb, ID.pedro),
  });
  let sessoes = await entrar();
  type Pessoa = keyof typeof sessoes;

  const chamar = (nome: NomeRota, quem: Pessoa, c: Chamada = {}) =>
    amb.chamar(nome, { cookie: sessoes[quem], condominio: ID.jardim, ...c });
  const noJardim = <T>(fn: (tx: Transacao) => Promise<T>) =>
    comCondominio(amb.banco.db, { condominioId: ID.jardim, usuarioId: null }, fn);

  return {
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
    /** Muda o dia e renova as sessões (a da gestão dura 12 h). */
    async irPara(dia: string) {
      amb.relogio.definir(`${dia}T12:00:00-03:00`);
      sessoes = await entrar();
    },
    configurar: (configuracoes: Record<string, unknown>) =>
      noJardim((tx) =>
        tx
          .update(schema.condominios)
          .set({ configuracoes })
          .where(eq(schema.condominios.id, ID.jardim)),
      ),
    /** Conexão ativa com o banco simulado (na prática, quem cria é a A7). */
    conectarSimulado: () =>
      noJardim((tx) =>
        tx.insert(schema.conexoesBancarias).values({
          condominioId: ID.jardim,
          contaFinanceiraId: CONTA,
          provedor: 'simulado',
          credenciaisCifradas: 'nao-usada',
          chaveVersao: 1,
          status: 'ativa',
          criadoPor: ID.carlos,
        }),
      ),
    async arquivo(condominioId = ID.jardim, extra: Partial<{ caminho: string }> = {}) {
      const id = crypto.randomUUID();
      await comCondominio(amb.banco.db, { condominioId, usuarioId: null }, (tx) =>
        tx.insert(schema.arquivos).values({
          id,
          condominioId,
          nomeOriginal: 'comprovante.pdf',
          caminho: `${condominioId}/${id}.pdf`,
          tipoMime: 'application/pdf',
          tamanho: 10,
          sha256: 'x',
          enviadoPor: ID.carlos,
          ...extra,
        }),
      );
      return id;
    },
  };
}

export type Financeiro = Awaited<ReturnType<typeof criarFinanceiro>>;
