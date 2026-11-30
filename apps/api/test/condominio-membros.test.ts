/** Membros, convites, troca de síndico e acesso de suporte (PRD §3, §6.4, §8.6). */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { comPlataforma, schema } from '@kondify/db';
import { idFixo } from '@kondify/db/seed';
import type { NomeRota } from '@kondify/shared/api';
import { hashToken } from '../src/servicos/cripto.js';
import {
  ID,
  SENHA,
  ativarTotp,
  criarAmbiente,
  definirSenha,
  sessaoDe,
  type Ambiente,
  type Chamada,
} from './ajuda.js';

const { acessosSuporte, arquivos, assinaturas, auditoria, convites, documentos, membros } = schema;
const { documentoSignatarios, unidades } = schema;

const A101 = idFixo('unidade:jardim:0:101');
const DA_JULIA = idFixo('unidade:jardim:0:201');
const DO_AURORA = idFixo('unidade:aurora:-:11');
const M = {
  carlos: idFixo('membro:carlos:jardim:sindico:-'),
  marta: idFixo('membro:marta:jardim:conselheiro:-'),
  antonio: idFixo('membro:antonio:jardim:porteiro:-'),
  julia: idFixo('membro:julia:jardim:morador:2'),
  pedro: idFixo('membro:pedro:jardim:morador:3'),
  lucas: idFixo('membro:lucas:aurora:morador:1'),
};

let amb: Ambiente;
let carlos: string;
let rafael: string;
let marta: string;

beforeAll(async () => {
  amb = await criarAmbiente({ rateLimit: false });
  for (const id of [ID.carlos, ID.rafael, ID.marta, ID.super]) await ativarTotp(amb, id);
  carlos = await sessaoDe(amb, ID.carlos, { doisFatores: true, reautenticado: true });
  rafael = await sessaoDe(amb, ID.rafael, { doisFatores: true, reautenticado: true });
  marta = await sessaoDe(amb, ID.marta, { doisFatores: true, reautenticado: true });
});
afterAll(async () => {
  await amb.fechar();
});

const jardim = (nome: NomeRota, cookie: string, c: Chamada = {}) =>
  amb.chamar(nome, { cookie, condominio: ID.jardim, ...c });
const db = <T>(fn: Parameters<typeof comPlataforma<T>>[1]) => comPlataforma(amb.banco.db, fn);
const mudar = (cookie: string, id: string, corpo: unknown) =>
  jardim('membroAtualizar', cookie, { params: { id }, corpo });
const sindicos = () =>
  db((tx) =>
    tx
      .select({ usuarioId: membros.usuarioId })
      .from(membros)
      .where(
        and(
          eq(membros.condominioId, ID.jardim),
          eq(membros.papel, 'sindico'),
          eq(membros.ativo, true),
        ),
      ),
  ).then((l) => l.map((x) => x.usuarioId));

/** Rafael vira subsíndico do Jardim (no seed ele é contador). */
async function rafaelSubsindico() {
  await db((tx) =>
    tx
      .update(membros)
      .set({ papel: 'subsindico' })
      .where(and(eq(membros.usuarioId, ID.rafael), eq(membros.condominioId, ID.jardim))),
  );
}

let seq = 0;
/** Documento com os signatários pedidos e as assinaturas de `assinou`. */
async function documento(
  condominioId: string,
  signatarios: string[],
  assinou: string[],
  pasta = 'atas',
): Promise<string> {
  seq += 1;
  const n = String(seq).padStart(12, '0');
  return db(async (tx) => {
    const [a] = await tx
      .insert(arquivos)
      .values({
        condominioId,
        nomeOriginal: 'ata.pdf',
        caminho: `${condominioId}/3f0c7a8e-2b1d-4c5e-9f00-${n}.pdf`,
        tipoMime: 'application/pdf',
        tamanho: 10,
        sha256: 'x',
      })
      .returning();
    const [d] = await tx
      .insert(documentos)
      .values({
        condominioId,
        titulo: 'Ata de eleição',
        pasta,
        visibilidade: 'publica',
        hashSha256: '0'.repeat(64),
        arquivoId: a!.id,
        assinado: assinou.length > 0,
      })
      .returning();
    for (const usuarioId of signatarios)
      await tx.insert(documentoSignatarios).values({ condominioId, documentoId: d!.id, usuarioId });
    for (const usuarioId of assinou)
      await tx.insert(assinaturas).values({
        condominioId,
        documentoId: d!.id,
        usuarioId,
        evidencias: {},
        codigoVerificacao: `${n}-${usuarioId}`,
      });
    return d!.id;
  });
}

describe('membros', () => {
  beforeAll(rafaelSubsindico);

  it('pagina em ordem de nome, sem repetir nem pular', async () => {
    const nomes: string[] = [];
    let cursor: string | null = null;
    do {
      const r = await jardim('membrosListar', marta, {
        query: { limite: '2', ...(cursor ? { cursor } : {}) },
      });
      expect(r.statusCode, r.body).toBe(200);
      const corpo = r.json() as { itens: { nome: string }[]; proximoCursor: string | null };
      nomes.push(...corpo.itens.map((m) => m.nome));
      cursor = corpo.proximoCursor;
    } while (cursor && nomes.length < 50);
    expect(nomes).toHaveLength(7);
    expect(nomes.filter((n) => n === 'Marta Conselheira')).toHaveLength(2);
    expect(nomes[0]).toBe('Antônio Porteiro');
    const ruim = await jardim('membrosListar', carlos, { query: { cursor: 'lixo' } });
    expect(ruim.statusCode).toBe(400);
  });

  it('ninguém vira síndico nem deixa de ser por aqui, nem pelo próprio síndico', async () => {
    for (const cookie of [carlos, rafael]) {
      expect((await mudar(cookie, M.antonio, { papel: 'sindico' })).statusCode).toBe(403);
      expect((await mudar(cookie, M.carlos, { papel: 'porteiro' })).statusCode).toBe(403);
      expect((await mudar(cookie, M.carlos, { ativo: false })).statusCode).toBe(403);
      const revogar = await jardim('membroRevogar', cookie, { params: { id: M.carlos } });
      expect(revogar.statusCode).toBe(403);
      const convite = await jardim('conviteCriar', cookie, {
        corpo: { nome: 'X', email: 'x@kondify.test', papel: 'sindico' },
      });
      expect(convite.statusCode).toBe(403);
    }
    expect(await sindicos()).toEqual([ID.carlos]);
  });

  it('subsíndico não altera nenhum vínculo do síndico nem troca o síndico', async () => {
    const [extra] = await db((tx) =>
      tx
        .insert(membros)
        .values({
          condominioId: ID.jardim,
          usuarioId: ID.carlos,
          papel: 'morador',
          unidadeId: A101,
          subtipo: 'proprietario',
        })
        .returning(),
    );
    const params = { id: extra!.id };
    expect((await mudar(rafael, extra!.id, { ativo: false })).statusCode).toBe(403);
    expect((await jardim('membroRevogar', rafael, { params })).statusCode).toBe(403);
    const ata = await documento(ID.jardim, [ID.marta], [ID.marta]);
    const troca = await jardim('trocarSindico', rafael, {
      corpo: { novoSindicoMembroId: M.marta, ataDocumentoId: ata },
    });
    expect(troca.statusCode).toBe(403);
    expect((await mudar(carlos, extra!.id, { ativo: false })).statusCode).toBe(200);
  });

  it('morador exige unidade deste condomínio; outros papéis ficam sem unidade', async () => {
    expect((await mudar(carlos, M.antonio, { papel: 'morador' })).statusCode).toBe(400);
    const alheia = await mudar(carlos, M.antonio, {
      papel: 'morador',
      subtipo: 'inquilino',
      unidadeId: DO_AURORA,
    });
    expect(alheia.statusCode).toBe(400);
    expect(alheia.json().campos).toHaveProperty('unidadeId');
    const vira = await mudar(carlos, M.pedro, { papel: 'administrativo' });
    expect(vira.json()).toMatchObject({ papel: 'administrativo', unidadeId: null, subtipo: null });
    const volta = { papel: 'morador', subtipo: 'inquilino', unidadeId: DA_JULIA };
    expect((await mudar(carlos, M.pedro, volta)).json()).toMatchObject(volta);
    expect((await mudar(carlos, M.lucas, { ativo: false })).statusCode).toBe(404);
  });

  it('revogar corta o acesso em todos os papéis, cancela convites e tira o responsável', async () => {
    const julia = await sessaoDe(amb, ID.julia);
    expect((await jardim('blocosListar', julia)).statusCode).toBe(200);
    await db((tx) =>
      tx
        .update(unidades)
        .set({ responsavelFinanceiroId: ID.julia })
        .where(eq(unidades.id, DA_JULIA)),
    );
    const convite = await jardim('conviteCriar', carlos, {
      corpo: { nome: 'Júlia', email: 'julia@kondify.test', papel: 'conselheiro' },
    });
    expect(convite.statusCode, convite.body).toBe(200);

    const r = await jardim('membroRevogar', rafael, { params: { id: M.julia } });
    expect(r.statusCode, r.body).toBe(204);
    expect((await jardim('blocosListar', julia)).json().codigo).toBe('condominio_invalido');
    const [c] = await db((tx) =>
      tx.select().from(convites).where(eq(convites.id, convite.json().id)),
    );
    expect(c!.status).toBe('revogado');
    const [u] = await db((tx) => tx.select().from(unidades).where(eq(unidades.id, DA_JULIA)));
    expect(u!.responsavelFinanceiroId).toBeNull();
    const alheio = await jardim('membroRevogar', carlos, { params: { id: M.lucas } });
    expect(alheio.statusCode).toBe(404);
  });

  it('não reativa quem excluiu a conta', async () => {
    const usuarioId = idFixo('usuario:teste-excluido');
    const [m] = await db(async (tx) => {
      await tx.insert(schema.usuarios).values({
        id: usuarioId,
        nome: 'Usuário removido',
        email: 'removido@anonimizado.invalid',
        anonimizadoEm: amb.relogio.agora(),
      });
      return tx
        .insert(membros)
        .values({ condominioId: ID.jardim, usuarioId, papel: 'porteiro', ativo: false })
        .returning();
    });
    expect((await mudar(carlos, m!.id, { ativo: true })).statusCode).toBe(409);
  });
});

describe('convites', () => {
  const base = { nome: 'Nova Moradora', papel: 'morador', subtipo: 'proprietario' };
  const criar = (extra: Record<string, unknown> = {}) =>
    jardim('conviteCriar', carlos, {
      corpo: { ...base, unidadeId: A101, email: 'nova@kondify.test', ...extra },
    });
  const tokenDe = (texto: string) => /\/convite\/([A-Za-z0-9_-]+)/.exec(texto)![1]!;
  const info = (token: string) => amb.chamar('authConviteInfo', { params: { token } });

  it('vai por e-mail, guarda só o hash, vale 7 dias e serve uma vez', async () => {
    const r = await criar();
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).not.toHaveProperty('link');
    await amb.app.deps.aguardarTarefas();
    const token = tokenDe(amb.mailer.enviados.at(-1)!.texto);
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    const [c] = await db((tx) => tx.select().from(convites).where(eq(convites.id, r.json().id)));
    expect(c!.tokenHash).toBe(hashToken(amb.config, token));
    expect(c!.expiraEm.getTime() - amb.relogio.agora().getTime()).toBe(7 * 24 * 60 * 60 * 1000);
    expect((await criar()).statusCode).toBe(409);

    const aceitar = () =>
      amb.chamar('authConviteAceitar', {
        corpo: { token, nome: 'Nova Moradora', senha: SENHA, aceiteTermos: true },
      });
    const aceite = await aceitar();
    expect(aceite.statusCode, aceite.body).toBe(200);
    expect((await aceitar()).statusCode).toBe(400);
    const params = { id: r.json().id as string };
    expect((await jardim('conviteRevogar', carlos, { params })).statusCode).toBe(409);
    expect((await jardim('conviteReenviar', carlos, { params })).statusCode).toBe(409);

    const trilha = await db((tx) =>
      tx.select().from(auditoria).where(eq(auditoria.entidadeId, params.id)),
    );
    expect(trilha.map((t) => t.acao)).toContain('convite.criado');
    expect(JSON.stringify(trilha)).not.toContain(token);
    expect(JSON.stringify(trilha)).not.toContain('nova@kondify.test');
  });

  it('link manual não manda e-mail; reenviar troca o token; vencido e revogado não valem', async () => {
    const enviados = amb.mailer.enviados.length;
    const r = await criar({ email: 'manual@kondify.test', gerarLink: true });
    await amb.app.deps.aguardarTarefas();
    expect(amb.mailer.enviados).toHaveLength(enviados);
    const antigo = tokenDe(r.json().link);
    expect((await info(antigo)).statusCode).toBe(200);

    const params = { id: r.json().id as string };
    expect((await jardim('conviteReenviar', carlos, { params })).statusCode).toBe(200);
    await amb.app.deps.aguardarTarefas();
    const novo = tokenDe(amb.mailer.enviados.at(-1)!.texto);
    expect((await info(antigo)).statusCode).toBe(400);
    expect((await info(novo)).statusCode).toBe(200);

    const antes = amb.relogio.agora();
    amb.relogio.avancar(7 * 24 * 60 * 60 * 1000);
    expect((await info(novo)).statusCode).toBe(400);
    amb.relogio.definir(antes);
    expect((await jardim('conviteRevogar', carlos, { params })).statusCode).toBe(204);
    expect((await info(novo)).statusCode).toBe(400);
  });

  it('recusa unidade de outro condomínio, falta de e-mail e convite alheio', async () => {
    const alheia = await criar({ email: 'outra@kondify.test', unidadeId: DO_AURORA });
    expect(alheia.json().campos).toHaveProperty('unidadeId');
    const sem = await criar({ email: undefined, gerarLink: true });
    expect(sem.statusCode).toBe(400);
    expect(sem.json().campos).toHaveProperty('email');
    const lista = (await jardim('convitesListar', carlos, { query: { limite: '1' } })).json();
    expect(lista.itens).toHaveLength(1);
    expect(lista.proximoCursor).toBeTruthy();
    const id = lista.itens[0].id as string;
    const resto = await jardim('convitesListar', carlos, {
      query: { cursor: lista.proximoCursor },
    });
    expect(resto.json().itens.map((c: { id: string }) => c.id)).not.toContain(id);

    await ativarTotp(amb, ID.beatriz);
    const beatriz = await sessaoDe(amb, ID.beatriz, { doisFatores: true });
    for (const rota of ['conviteReenviar', 'conviteRevogar'] as const) {
      const r = await amb.chamar(rota, {
        cookie: beatriz,
        condominio: ID.aurora,
        params: { id },
      });
      expect(r.statusCode, rota).toBe(404);
    }
  });
});

describe('acesso de suporte', () => {
  it('só com acesso vigente, só leitura, auditado, e acaba na revogação ou no prazo', async () => {
    const suporte = await sessaoDe(amb, ID.super, { doisFatores: true, reautenticado: true });
    const ler = () => jardim('membrosListar', suporte);
    expect((await ler()).json().codigo).toBe('condominio_invalido');

    const conceder = (cookie: string, horas: number) =>
      jardim('acessoSuporteConceder', cookie, { corpo: { motivo: 'Erro no boleto', horas } });
    expect((await conceder(rafael, 1)).statusCode).toBe(403);
    expect((await conceder(carlos, 73)).statusCode).toBe(400);
    const semReauth = await sessaoDe(amb, ID.carlos, { doisFatores: true });
    expect((await conceder(semReauth, 1)).json().codigo).toBe('reautenticar');

    const r = await conceder(carlos, 2);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().concedidoPor).toBe('Carlos Síndico');
    expect((await ler()).statusCode).toBe(200);
    const aurora = { cookie: suporte, condominio: ID.aurora };
    expect((await amb.chamar('membrosListar', aurora)).json().codigo).toBe('condominio_invalido');
    const escrever = await jardim('blocoCriar', suporte, { corpo: { nome: 'Suporte' } });
    expect(escrever.statusCode).toBe(403);
    const semPapel = await jardim('convitesListar', suporte);
    expect(semPapel.statusCode).toBe(403);
    const sem2fa = await sessaoDe(amb, ID.super);
    expect((await jardim('membrosListar', sem2fa)).json().codigo).toBe('2fa_pendente');
    const trilha = await db((tx) =>
      tx.select().from(auditoria).where(eq(auditoria.entidadeId, r.json().id)),
    );
    expect(trilha.filter((t) => t.acao === 'suporte.leitura')).toMatchObject([
      { usuarioId: ID.super, condominioId: ID.jardim, depois: { caminho: '/api/membros' } },
    ]);

    const params = { id: r.json().id as string };
    expect((await jardim('acessoSuporteRevogar', rafael, { params })).statusCode).toBe(204);
    expect((await ler()).statusCode).toBe(403);
    const [a] = await db((tx) =>
      tx.select().from(acessosSuporte).where(eq(acessosSuporte.id, params.id)),
    );
    expect(a!.revogadoEm).not.toBeNull();

    await conceder(carlos, 1);
    expect((await ler()).statusCode).toBe(200);
    const antes = amb.relogio.agora();
    amb.relogio.avancar(60 * 60 * 1000);
    expect((await ler()).json().codigo).toBe('condominio_invalido');
    amb.relogio.definir(antes);
  });
});

describe('troca de síndico', () => {
  const trocar = (cookie: string, novoSindicoMembroId: string, ataDocumentoId: string) =>
    jardim('trocarSindico', cookie, { corpo: { novoSindicoMembroId, ataDocumentoId } });

  beforeEach(async () => {
    expect(await sindicos()).toHaveLength(1);
  });

  it('recusa sem reautenticação, ata alheia, de outra pasta ou sem todas as assinaturas', async () => {
    const ata = await documento(ID.jardim, [ID.marta], [ID.marta]);
    const semReauth = await sessaoDe(amb, ID.carlos, { doisFatores: true });
    expect((await trocar(semReauth, M.marta, ata)).json().codigo).toBe('reautenticar');
    for (const ruim of [
      await documento(ID.aurora, [ID.beatriz], [ID.beatriz]),
      await documento(ID.jardim, [ID.marta], [ID.marta], 'outros'),
      await documento(ID.jardim, [ID.marta, ID.antonio], [ID.marta]),
      await documento(ID.jardim, [], []),
    ]) {
      const r = await trocar(carlos, M.marta, ruim);
      expect(r.json().campos, r.body).toHaveProperty('ataDocumentoId');
    }
    expect((await trocar(carlos, M.lucas, ata)).statusCode).toBe(404);
    expect((await trocar(carlos, M.carlos, ata)).statusCode).toBe(400);
    expect((await trocar(carlos, M.julia, ata)).statusCode).toBe(400); // revogada acima
    expect(await sindicos()).toEqual([ID.carlos]);
  });

  it('duas trocas simultâneas: só uma vale e o condomínio fica com um síndico', async () => {
    const ata = await documento(ID.jardim, [ID.marta], [ID.marta]);
    const status = (
      await Promise.all([trocar(carlos, M.marta, ata), trocar(carlos, M.antonio, ata)])
    ).map((r) => r.statusCode);
    expect(status.sort()).toEqual([200, 403]);
    const [atual, ...resto] = await sindicos();
    expect(resto).toEqual([]);
    expect([ID.marta, ID.antonio]).toContain(atual);
    expect((await jardim('convitesListar', carlos)).statusCode).toBe(403);
    // O novo síndico não acumula outro papel de gestão.
    const papeis = await db((tx) =>
      tx
        .select({ papel: membros.papel })
        .from(membros)
        .where(
          and(
            eq(membros.condominioId, ID.jardim),
            eq(membros.usuarioId, atual!),
            eq(membros.ativo, true),
          ),
        ),
    );
    expect(papeis.map((p) => p.papel).filter((p) => p !== 'morador')).toEqual(['sindico']);
  });

  it('troca e exclusão da conta do novo síndico ao mesmo tempo não deixam o condomínio sem síndico', async () => {
    const [atual] = await sindicos();
    const alvo = atual === ID.marta ? M.antonio : M.marta;
    const alvoUsuario = atual === ID.marta ? ID.antonio : ID.marta;
    await db((tx) => tx.update(membros).set({ ativo: true }).where(eq(membros.id, alvo)));
    await definirSenha(amb, alvoUsuario);
    if (atual === ID.antonio) await ativarTotp(amb, ID.antonio);
    const sindico = await sessaoDe(amb, atual!, { doisFatores: true, reautenticado: true });
    const saindo = await sessaoDe(amb, alvoUsuario, { doisFatores: true, reautenticado: true });
    const ata = await documento(ID.jardim, [ID.lucas], [ID.lucas]);
    await Promise.all([
      trocar(sindico, alvo, ata),
      amb.chamar('meExcluir', { cookie: saindo, corpo: { senha: SENHA, confirmacao: 'EXCLUIR' } }),
    ]);
    expect(await sindicos()).toHaveLength(1);
  });
});
