/** Atalhos dos testes da comunidade: uma pessoa de cada papel nos dois condomínios do seed. */
import { eq, like } from 'drizzle-orm';
import { expect } from 'vitest';
import { comCondominio, comPlataforma, schema, type Transacao } from '@kondify/db';
import { idFixo } from '@kondify/db/seed';
import type { NomeRota } from '@kondify/shared/api';
import type { SaidaHandler } from '../src/http/registrar.js';
import { ID, ativarTotp, criarAmbiente, sessaoDe, type Ambiente, type Chamada } from './ajuda.js';

export const unidade = (bloco: 0 | 1, numero: string) =>
  idFixo(`unidade:jardim:${bloco}:${numero}`);
/** Unidades do seed: Marta (101 → índice 1 = 102), Júlia (201) e Pedro (202), no Bloco A. */
export const DA_MARTA = unidade(0, '102');
export const DA_JULIA = unidade(0, '201');
export const DO_PEDRO = unidade(0, '202');
export const DO_LUCAS = idFixo('unidade:aurora:-:12');

/** Com 2FA: gestão, conselho e contador. Os demais entram só com a senha. */
const COM_2FA = ['carlos', 'marta', 'rafael', 'beatriz', 'antonia'] as const;
const SEM_2FA = ['julia', 'pedro', 'antonio', 'lucas'] as const;
export type Pessoa = (typeof COM_2FA)[number] | (typeof SEM_2FA)[number];
const DO_AURORA: Pessoa[] = ['beatriz', 'lucas'];

/** Administrativa do Jardim (o seed não tem). */
export const ANTONIA = idFixo('usuario:antonia');
export const idDe = (p: Pessoa) => (p === 'antonia' ? ANTONIA : ID[p]);

export async function criarComunidade() {
  const amb: Ambiente = await criarAmbiente({ rateLimit: false });
  const noCondominio = <T>(condominioId: string, fn: (tx: Transacao) => Promise<T>) =>
    comCondominio(amb.banco.db, { condominioId, usuarioId: null }, fn);

  await comPlataforma(amb.banco.db, (tx) =>
    tx.insert(schema.usuarios).values({
      id: ANTONIA,
      nome: 'Antônia Administrativa',
      email: 'antonia@kondify.test',
      termosAceitosEm: new Date('2026-11-01T12:00:00Z'),
    }),
  );
  await noCondominio(ID.jardim, (tx) =>
    tx
      .insert(schema.membros)
      .values({ condominioId: ID.jardim, usuarioId: ANTONIA, papel: 'administrativo' }),
  );
  for (const p of COM_2FA) await ativarTotp(amb, idDe(p));

  let sessoes = new Map<Pessoa, string>();
  async function entrar() {
    sessoes = new Map();
    for (const p of COM_2FA)
      sessoes.set(p, await sessaoDe(amb, idDe(p), { doisFatores: true, reautenticado: true }));
    for (const p of SEM_2FA) sessoes.set(p, await sessaoDe(amb, idDe(p)));
  }
  await entrar();

  const chamar = (nome: NomeRota, quem: Pessoa, c: Chamada = {}) =>
    amb.chamar(nome, {
      cookie: sessoes.get(quem)!,
      condominio: DO_AURORA.includes(quem) ? ID.aurora : ID.jardim,
      ...c,
    });

  return {
    amb,
    chamar,
    noCondominio,
    noJardim: <T>(fn: (tx: Transacao) => Promise<T>) => noCondominio(ID.jardim, fn),
    /** Chama e exige sucesso. */
    async ok<N extends NomeRota>(nome: N, quem: Pessoa, c: Chamada = {}) {
      const r = await chamar(nome, quem, c);
      expect(r.statusCode, `${nome}: ${r.body}`).toBe(200);
      return r.json() as SaidaHandler<N>;
    },
    /** Chama e devolve só o status (para conferir permissões em sequência). */
    async status(nome: NomeRota, quem: Pessoa, c: Chamada = {}) {
      return (await chamar(nome, quem, c)).statusCode;
    },
    /** Muda o instante e renova as sessões (a da gestão dura 12 h). */
    async irPara(instante: string) {
      amb.relogio.definir(instante);
      await entrar();
    },
    /** Arquivo já enviado por `quem`. */
    async arquivo(quem: Pessoa, tipoMime = 'application/pdf') {
      const id = crypto.randomUUID();
      const condominioId = DO_AURORA.includes(quem) ? ID.aurora : ID.jardim;
      await noCondominio(condominioId, (tx) =>
        tx.insert(schema.arquivos).values({
          id,
          condominioId,
          nomeOriginal: tipoMime === 'application/pdf' ? 'arquivo.pdf' : 'foto.png',
          caminho: `${condominioId}/${id}.${tipoMime === 'application/pdf' ? 'pdf' : 'png'}`,
          tipoMime,
          tamanho: 10,
          sha256: id.replaceAll('-', '').repeat(2),
          enviadoPor: idDe(quem),
        }),
      );
      return id;
    },
    /** Avisos na fila cuja chave começa com `prefixo`: quem recebe e quando. */
    async avisos(prefixo: string) {
      const linhas = await comPlataforma(amb.banco.db, (tx) =>
        tx
          .select()
          .from(schema.jobs)
          .where(like(schema.jobs.chaveUnica, `${prefixo}%`)),
      );
      return linhas.map((j) => ({
        tipo: j.tipo,
        condominioId: j.condominioId,
        executarEm: j.executarEm.toISOString(),
        payload: j.payload as {
          usuarioId: string;
          categoria: string;
          titulo: string;
          corpo: string;
        },
      }));
    },
    desativarMembro: (usuarioId: string, ativo: boolean) =>
      noCondominio(ID.jardim, (tx) =>
        tx.update(schema.membros).set({ ativo }).where(eq(schema.membros.usuarioId, usuarioId)),
      ),
  };
}

export type Comunidade = Awaited<ReturnType<typeof criarComunidade>>;
