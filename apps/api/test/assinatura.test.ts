/** Ata em PDF, assinatura com código, manifesto e verificação pública (PRD §9.4, §9.5, D6). */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { PDFDict, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { schema } from '@kondify/db';
import { idFixo } from '@kondify/db/seed';
import { configTeste } from '../src/app.js';
import { caminhoAbsoluto, sha256 } from '../src/servicos/arquivos.js';
import { cifrar, hashCpf } from '../src/servicos/cripto.js';
import { ID, UUID_X, sessaoDe } from './ajuda.js';
import { A102, A201, criarAssembleias, type Pessoa, type Teste } from './assembleias-ajuda.js';

const s = schema;
const CPF = '52998224725';
const arquivosDir = mkdtempSync(join(tmpdir(), 'kondify-assinatura-'));
let t: Teste;

beforeAll(async () => {
  t = await criarAssembleias({ config: configTeste({ arquivosDir }) });
  await t.amb.banco.db
    .update(s.usuarios)
    .set({
      cpfCifrado: cifrar(t.amb.config, CPF, `cpf:${ID.julia}`),
      cpfHash: hashCpf(t.amb.config, CPF),
    })
    .where(eq(s.usuarios.id, ID.julia));
});
afterAll(async () => {
  await t.amb.fechar();
  rmSync(arquivosDir, { recursive: true, force: true });
});

/** Assembleia encerrada, com um voto e uma presença. */
async function encerrada() {
  await t.quitar(A102);
  const a = await t.sessaoAberta();
  await t.ok('assembleiaPresenca', 'marta', { params: { id: a.id }, corpo: { unidadeId: A102 } });
  await t.abrirItem(a);
  await t.votar(a, 'marta', A102, 'sim');
  return t.ok('assembleiaEncerrar', 'carlos', { params: { id: a.id } });
}

async function emAssinatura(signatarios: string[], conteudo = '# Ata\nTexto da ata.') {
  const a = await encerrada();
  const params = { id: a.id };
  await t.ok('assembleiaAtaSalvar', 'carlos', { params, corpo: { conteudo } });
  const ata = await t.ok('assembleiaAtaFinalizar', 'carlos', {
    params,
    corpo: { signatarioUsuarioIds: signatarios },
  });
  return { params, documentoId: ata.documentoId!, hash: ata.hashSha256!, ata };
}

async function pedirCodigo(quem: Pessoa, documentoId: string) {
  const antes = (await t.amb.emails()).length;
  const r = await t.ok('assinarCodigo', quem, { params: { id: documentoId }, corpo: {} });
  const emails = await t.amb.emails();
  expect(emails).toHaveLength(antes + 1);
  const email = emails.at(-1)!;
  return { ...r, email, codigo: /\n(\d{6})\n/.exec(email.texto)![1]! };
}

const assinar = (quem: Pessoa, documentoId: string, codigo: string, hashSha256: string) =>
  t.chamar('assinar', quem, {
    params: { id: documentoId },
    corpo: { codigo, hashSha256, aceite: true },
  });

async function assinarTudo(quem: Pessoa, documentoId: string, hash: string) {
  const { codigo } = await pedirCodigo(quem, documentoId);
  const r = await assinar(quem, documentoId, codigo, hash);
  expect(r.statusCode, r.body).toBe(200);
  return r.json() as { codigoVerificacao: string };
}

const verificar = (codigo: string) => t.amb.chamar('verificar', { params: { codigo } });
const outroCodigo = (c: string) => String((Number(c) + 1) % 1_000_000).padStart(6, '0');

async function arquivoDe(documentoId: string) {
  const [d] = await t.noJardim((tx) =>
    tx
      .select({ doc: s.documentos, arquivo: s.arquivos })
      .from(s.documentos)
      .innerJoin(s.arquivos, eq(s.arquivos.id, s.documentos.arquivoId))
      .where(eq(s.documentos.id, documentoId)),
  );
  const caminho = caminhoAbsoluto(arquivosDir, d!.arquivo.caminho);
  return { doc: d!.doc, caminho, conteudo: await readFile(caminho) };
}

const versaoComManifesto = async (documentoId: string) => {
  const [v] = await t.noJardim((tx) =>
    tx.select().from(s.documentos).where(eq(s.documentos.versaoDe, documentoId)),
  );
  return v!;
};

describe('ata', () => {
  it('rascunho com presença e apuração, só para a gestão, e sem caractere perdido no PDF', async () => {
    const a = await encerrada();
    const params = { id: a.id };
    expect((await t.chamar('assembleiaAtaObter', 'julia', { params })).statusCode).toBe(404);
    const r = await t.ok('assembleiaAtaObter', 'carlos', { params });
    expect(r).toMatchObject({ documentoId: null, hashSha256: null, signatariosPendentes: [] });
    expect(r.conteudo).toContain('Bloco A · 102: Marta Conselheira (peso 0,125000)');
    expect(r.conteudo).toContain('Resultado: Aprovado. Peso votante: 0,125000.');

    const corpo = (conteudo: string) => ({ params, corpo: { conteudo } });
    const ruim = await t.chamar('assembleiaAtaSalvar', 'carlos', corpo('Aprovado 👍'));
    expect(ruim.statusCode).toBe(400);
    expect(ruim.json().erro).toContain('👍');
    const salva = await t.ok('assembleiaAtaSalvar', 'carlos', corpo('“Olá” – ação…'));
    expect(salva.conteudo).toBe('"Olá" - ação...');
    expect(await t.ok('assembleiaObter', 'julia', { params })).toMatchObject({
      status: 'ata_em_redacao',
      ataDocumentoId: null,
    });

    for (const ids of [[UUID_X], [ID.carlos, ID.beatriz]]) {
      const f = await t.chamar('assembleiaAtaFinalizar', 'carlos', {
        params,
        corpo: { signatarioUsuarioIds: ids },
      });
      expect(f.statusCode).toBe(400);
    }
    expect((await t.chamar('assembleiaAtaSalvar', 'marta', corpo('x'))).statusCode).toBe(403);
  });

  it('antes do encerramento não há ata', async () => {
    const a = await t.sessaoAberta();
    const params = { id: a.id };
    for (const r of [
      await t.chamar('assembleiaAtaObter', 'carlos', { params }),
      await t.chamar('assembleiaAtaSalvar', 'carlos', { params, corpo: { conteudo: 'x' } }),
      await t.chamar('assembleiaAtaFinalizar', 'carlos', {
        params,
        corpo: { signatarioUsuarioIds: [ID.carlos] },
      }),
    ])
      expect(r.statusCode).toBe(409);
  });

  it('assinada por todos: manifesto com o original anexado, pasta atas e troca de síndico', async () => {
    const { params, documentoId, hash, ata } = await emAssinatura([ID.carlos, ID.julia]);
    expect(ata.signatariosPendentes).toEqual(['Carlos Síndico', 'Júlia Moradora']);
    expect(sha256((await arquivoDe(documentoId)).conteudo)).toBe(hash);
    const trocar = () =>
      t.chamar('trocarSindico', 'carlos', {
        corpo: {
          novoSindicoMembroId: idFixo('membro:julia:jardim:morador:2'),
          ataDocumentoId: documentoId,
        },
      });

    const a1 = await assinarTudo('carlos', documentoId, hash);
    expect((await verificar(a1.codigoVerificacao)).json()).toMatchObject({
      valido: false,
      signatarios: [{ nome: 'Carlos Síndico' }],
    });
    expect((await trocar()).statusCode).toBe(400);
    const meio = await t.ok('assembleiaAtaObter', 'julia', { params });
    expect(meio).toMatchObject({ hashSha256: hash, signatariosPendentes: ['Júlia Moradora'] });

    const a2 = await assinarTudo('julia', documentoId, hash);
    expect(await t.ok('assembleiaObter', 'julia', { params })).toMatchObject({
      status: 'concluida',
      ataDocumentoId: documentoId,
    });
    const salvar = { params, corpo: { conteudo: 'outra' } };
    expect((await t.chamar('assembleiaAtaSalvar', 'carlos', salvar)).statusCode).toBe(409);

    // O original não mudou e continua sendo o documento das assinaturas.
    const original = await arquivoDe(documentoId);
    expect(original.doc).toMatchObject({
      pasta: 'atas',
      visibilidade: 'publica',
      assinado: true,
      hashSha256: hash,
      versao: 1,
    });
    expect(sha256(original.conteudo)).toBe(hash);

    const versao = await versaoComManifesto(documentoId);
    const final = await arquivoDe(versao.id);
    expect(versao).toMatchObject({ pasta: 'atas', versao: 2, assinado: true });
    expect(sha256(final.conteudo)).toBe(versao.hashSha256);
    const pdf = await PDFDocument.load(final.conteudo);
    const paginasOriginais = (await PDFDocument.load(original.conteudo)).getPageCount();
    expect(pdf.getPageCount()).toBeGreaterThan(paginasOriginais);
    expect(pdf.catalog.has(PDFName.of('Names'))).toBe(true);
    const anexos = pdf.context
      .enumerateIndirectObjects()
      .map(([, o]) => o)
      .filter(
        (o): o is PDFRawStream =>
          o instanceof PDFRawStream &&
          o.dict instanceof PDFDict &&
          o.dict.get(PDFName.of('Type')) === PDFName.of('EmbeddedFile'),
      )
      .map((o) => sha256(Buffer.from(decodePDFRawStream(o).decode())));
    expect(anexos).toEqual([hash]);

    // Verificação pública, sem login e com qualquer um dos códigos.
    for (const { codigoVerificacao } of [a1, a2]) {
      expect(codigoVerificacao).toMatch(/^([A-Z2-9]{4}-){3}[A-Z2-9]{4}$/);
      const v = await verificar(codigoVerificacao);
      expect(v.json()).toMatchObject({
        valido: true,
        titulo: 'Ata da AGE: Pintura da fachada',
        hashSha256: hash,
        condominio: 'Residencial Jardim das Flores',
        signatarios: [
          { nome: 'Carlos Síndico', cpfMascarado: null, metodo: 'codigo_email' },
          { nome: 'Júlia Moradora', cpfMascarado: '***.982.247-**' },
        ],
      });
      expect(v.body).not.toMatch(/52998224725|@kondify|127\.0\.0\.1|centavos/i);
      expect(v.headers['cache-control']).toBe('no-store');
    }

    const [ev] = await t.noJardim((tx) =>
      tx
        .select({ evidencias: s.assinaturas.evidencias })
        .from(s.assinaturas)
        .where(
          and(eq(s.assinaturas.documentoId, documentoId), eq(s.assinaturas.usuarioId, ID.julia)),
        ),
    );
    expect(ev!.evidencias).toMatchObject({
      usuarioId: ID.julia,
      email: 'julia@kondify.test',
      cpfMascarado: '***.982.247-**',
      ip: '127.0.0.1',
      userAgent: 'lightMyRequest',
      hashSha256: hash,
      metodo: 'codigo_email',
      aceite: `Li e concordo com o documento de hash ${hash}.`,
    });
    expect(JSON.stringify(ev)).not.toContain(CPF);

    const r = await trocar();
    expect(r.statusCode, r.body).toBeLessThan(300);
    // Desfaz a troca para os próximos testes.
    await t.amb.banco.db
      .update(s.membros)
      .set({ ativo: true })
      .where(and(eq(s.membros.usuarioId, ID.carlos), eq(s.membros.papel, 'sindico')));
    await t.amb.banco.db
      .delete(s.membros)
      .where(and(eq(s.membros.usuarioId, ID.julia), eq(s.membros.papel, 'sindico')));
  });

  it('editar em assinatura tira a versão antiga do ar; a nova precisa de todos de novo', async () => {
    const { params, documentoId, hash } = await emAssinatura([ID.carlos, ID.julia]);
    const parcial = await assinarTudo('carlos', documentoId, hash);
    const { codigo } = await pedirCodigo('julia', documentoId);

    await t.ok('assembleiaAtaSalvar', 'carlos', { params, corpo: { conteudo: 'Corrigida' } });
    expect((await assinar('julia', documentoId, codigo, hash)).statusCode).toBe(409);
    expect((await t.chamar('assembleiaAtaObter', 'julia', { params })).statusCode).toBe(404);
    const nova = await t.ok('assembleiaAtaFinalizar', 'carlos', {
      params,
      corpo: { signatarioUsuarioIds: [ID.carlos, ID.julia] },
    });
    expect(nova.documentoId).not.toBe(documentoId);
    expect(nova.hashSha256).not.toBe(hash);
    expect(nova.signatariosPendentes).toHaveLength(2);
    expect((await arquivoDe(nova.documentoId!)).doc).toMatchObject({
      versao: 2,
      versaoDe: documentoId,
      assinado: false,
    });

    const antiga = (await arquivoDe(documentoId)).doc;
    expect(antiga).toMatchObject({ visibilidade: 'gestao', assinado: true, hashSha256: hash });
    const negado = await t.chamar('assinarCodigo', 'julia', {
      params: { id: documentoId },
      corpo: {},
    });
    expect(negado.statusCode).toBe(409);
    expect((await verificar(parcial.codigoVerificacao)).json().valido).toBe(false);
  });
});

describe('código de assinatura', () => {
  it('é guardado só como hash, e o errado conta tentativa até bloquear', async () => {
    const { documentoId, hash } = await emAssinatura([ID.julia]);
    const c = await pedirCodigo('julia', documentoId);
    expect(c.enviadoPara).toBe('ju***@kondify.test');
    expect(c.email).toMatchObject({ para: 'julia@kondify.test' });
    expect(c.email.assunto).not.toContain(c.codigo);
    expect(Date.parse(c.expiraEm) - t.amb.relogio.agora().getTime()).toBe(10 * 60_000);
    const doCodigo = () =>
      t.noJardim((tx) =>
        tx
          .select()
          .from(s.codigosAssinatura)
          .where(eq(s.codigosAssinatura.documentoId, documentoId)),
      );
    expect((await doCodigo())[0]!.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(await doCodigo())).not.toContain(`"${c.codigo}"`);

    for (let i = 1; i <= 5; i++) {
      const r = await assinar('julia', documentoId, outroCodigo(c.codigo), hash);
      expect(r.json().codigo).toBe('codigo_invalido');
      expect((await doCodigo())[0]!.tentativas).toBe(i);
    }
    // Depois de 5 erros, nem o código certo vale.
    expect((await assinar('julia', documentoId, c.codigo, hash)).statusCode).toBe(400);
    const erros = await t.noJardim((tx) =>
      tx
        .select()
        .from(s.auditoria)
        .where(
          and(
            eq(s.auditoria.acao, 'documento.codigo_errado'),
            eq(s.auditoria.entidadeId, documentoId),
          ),
        ),
    );
    expect(erros).toHaveLength(5);
    expect(JSON.stringify(erros)).not.toContain(c.codigo);

    // O novo funciona. O hash da tela precisa ser o do documento, e o aceite é obrigatório.
    const novo = await pedirCodigo('julia', documentoId);
    expect((await assinar('julia', documentoId, novo.codigo, 'a'.repeat(64))).statusCode).toBe(409);
    const semAceite = await t.chamar('assinar', 'julia', {
      params: { id: documentoId },
      corpo: { codigo: novo.codigo, hashSha256: hash, aceite: false },
    });
    expect(semAceite.statusCode).toBe(400);
    expect((await assinar('julia', documentoId, novo.codigo, hash)).statusCode).toBe(200);
  });

  it('vencido, trocado por outro ou já usado não vale', async () => {
    const { documentoId, hash } = await emAssinatura([ID.julia, ID.carlos]);
    const vencido = await pedirCodigo('julia', documentoId);
    t.amb.relogio.avancar(10 * 60_000);
    expect((await assinar('julia', documentoId, vencido.codigo, hash)).statusCode).toBe(400);

    const antigo = await pedirCodigo('julia', documentoId);
    let atual = await pedirCodigo('julia', documentoId);
    // Um sorteio em um milhão repetiria o código.
    if (atual.codigo === antigo.codigo) atual = await pedirCodigo('julia', documentoId);
    expect((await assinar('julia', documentoId, antigo.codigo, hash)).statusCode).toBe(400);
    expect((await assinar('carlos', documentoId, atual.codigo, hash)).statusCode).toBe(400);

    t.amb.relogio.avancar(10 * 60_000 - 1);
    // Dois envios ao mesmo tempo: só um assina.
    const rs = await Promise.all([
      assinar('julia', documentoId, atual.codigo, hash),
      assinar('julia', documentoId, atual.codigo, hash),
    ]);
    expect(rs.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const pedir = { params: { id: documentoId }, corpo: {} };
    expect((await t.chamar('assinarCodigo', 'julia', pedir)).statusCode).toBe(409);
  });

  it('os erros também contam no bloqueio da conta, que pedir outro código não zera', async () => {
    const { documentoId, hash } = await emAssinatura([ID.julia]);
    await t.amb.reiniciar({ rateLimit: true });
    for (let i = 0; i < 5; i++) {
      const c = await pedirCodigo('julia', documentoId);
      await assinar('julia', documentoId, outroCodigo(c.codigo), hash);
    }
    const r = await assinar('julia', documentoId, '000000', hash);
    expect(r.statusCode).toBe(429);
    await t.amb.reiniciar({ rateLimit: false });
  });

  it('só o signatário, com 2FA quando o papel exige, e só por e-mail', async () => {
    const { documentoId } = await emAssinatura([ID.carlos, ID.julia]);
    const params = { id: documentoId };
    // Pedro é do condomínio e Beatriz é de outro: para os dois, o documento não existe.
    for (const quem of ['pedro', 'beatriz'] as const) {
      expect((await t.chamar('assinarCodigo', quem, { params, corpo: {} })).statusCode).toBe(404);
      expect((await assinar(quem, documentoId, '123456', 'a'.repeat(64))).statusCode).toBe(404);
    }
    expect((await t.amb.chamar('assinarCodigo', { params, corpo: {} })).statusCode).toBe(401);
    const parcial = await sessaoDe(t.amb, ID.carlos);
    const r = await t.amb.chamar('assinarCodigo', { cookie: parcial, params, corpo: {} });
    expect(r.json().codigo).toBe('2fa_pendente');
    await t.amb.banco.db
      .update(s.usuarios)
      .set({ totpAtivo: false })
      .where(eq(s.usuarios.id, ID.carlos));
    const sem2fa = await t.amb.chamar('assinarCodigo', { cookie: parcial, params, corpo: {} });
    expect(sem2fa.json().codigo).toBe('2fa_obrigatorio');
    await t.amb.banco.db
      .update(s.usuarios)
      .set({ totpAtivo: true })
      .where(eq(s.usuarios.id, ID.carlos));
    const zap = await t.chamar('assinarCodigo', 'julia', { params, corpo: { canal: 'whatsapp' } });
    expect(zap.statusCode).toBe(409);
  });
});

describe('documento alterado', () => {
  it('não pode ser assinado nem verificado como válido', async () => {
    const { documentoId, hash } = await emAssinatura([ID.carlos, ID.julia]);
    const { codigoVerificacao } = await assinarTudo('carlos', documentoId, hash);
    const { codigo } = await pedirCodigo('julia', documentoId);
    const original = await arquivoDe(documentoId);

    const alterado = Buffer.concat([original.conteudo, Buffer.from('\n% alterado')]);
    writeFileSync(original.caminho, alterado);
    const r = await assinar('julia', documentoId, codigo, hash);
    expect(r.statusCode).toBe(409);
    expect(r.json().erro).toContain('alterado');
    writeFileSync(original.caminho, original.conteudo);
    expect((await assinar('julia', documentoId, codigo, hash)).statusCode).toBe(200);
    const valido = async () => (await verificar(codigoVerificacao)).json().valido as boolean;
    expect(await valido()).toBe(true);

    const versao = await arquivoDe((await versaoComManifesto(documentoId)).id);
    for (const { caminho, conteudo } of [original, versao]) {
      const mudado = Buffer.from(conteudo);
      mudado[mudado.length - 10]! ^= 1;
      writeFileSync(caminho, mudado);
      expect(await valido()).toBe(false);
      rmSync(caminho);
      expect(await valido()).toBe(false);
      writeFileSync(caminho, conteudo);
      expect(await valido()).toBe(true);
    }

    // O banco recusa trocar o hash ou o arquivo, e apagar o documento ou a assinatura.
    const tentar = (fn: Parameters<typeof t.noJardim>[0]) =>
      expect(t.noJardim(fn)).rejects.toThrow();
    const doDoc = eq(s.documentos.id, documentoId);
    await tentar((tx) =>
      tx
        .update(s.documentos)
        .set({ hashSha256: 'b'.repeat(64) })
        .where(doDoc),
    );
    await tentar((tx) =>
      tx.update(s.documentos).set({ arquivoId: versao.doc.arquivoId }).where(doDoc),
    );
    await tentar((tx) =>
      tx
        .update(s.assinaturas)
        .set({ evidencias: {} })
        .where(eq(s.assinaturas.documentoId, documentoId)),
    );
    await tentar((tx) =>
      tx.delete(s.assinaturas).where(eq(s.assinaturas.documentoId, documentoId)),
    );
  });

  it('código de verificação desconhecido: 404, e formato inválido: 400', async () => {
    expect((await verificar('AAAA-BBBB-CCCC-DDDD')).statusCode).toBe(404);
    expect((await verificar('abc')).statusCode).toBe(400);
  });
});

describe('procuração digital', () => {
  async function criar() {
    const a = await t.sessaoAberta();
    const params = { id: a.id };
    const p = await t.ok('assembleiaProcuracaoCriar', 'julia', {
      params,
      corpo: { tipo: 'digital', unidadeId: A201, procuradorUsuarioId: ID.pedro },
    });
    const [d] = await t.noJardim((tx) =>
      tx
        .select({ id: s.documentos.id, hash: s.documentos.hashSha256 })
        .from(s.documentos)
        .innerJoin(s.procuracoes, eq(s.procuracoes.arquivoId, s.documentos.arquivoId))
        .where(eq(s.procuracoes.id, p.id)),
    );
    const status = async () =>
      (await t.ok('assembleiaProcuracoes', 'julia', { params })).itens.find((x) => x.id === p.id)!
        .status;
    return { a, params, p, doc: d!, status };
  }

  it('só vale depois da assinatura do proprietário', async () => {
    await t.quitar(A201);
    const { a, doc, status } = await criar();
    await t.abrirItem(a);
    expect((await t.votar(a, 'pedro', A201, 'sim')).statusCode).toBe(403);
    expect(
      (await t.chamar('assinarCodigo', 'pedro', { params: { id: doc.id }, corpo: {} })).statusCode,
    ).toBe(404);
    const { codigoVerificacao } = await assinarTudo('julia', doc.id, doc.hash);
    expect(await status()).toBe('valida');
    expect((await t.votar(a, 'pedro', A201, 'sim')).statusCode).toBe(200);
    expect((await verificar(codigoVerificacao)).json().valido).toBe(true);
  });

  it('revogada ou acima do limite, não pode ser assinada', async () => {
    const { params, p, doc, status } = await criar();
    const { codigo } = await pedirCodigo('julia', doc.id);
    await t.configurarVoto({ limiteProcuracoesPorProcurador: 0 });
    const acima = await assinar('julia', doc.id, codigo, doc.hash);
    expect(acima.statusCode).toBe(409);
    expect(acima.json().erro).toContain('limite');
    await t.configurarVoto({});
    await t.chamar('assembleiaProcuracaoRevogar', 'julia', { params: { ...params, itemId: p.id } });
    expect((await assinar('julia', doc.id, codigo, doc.hash)).statusCode).toBe(409);
    expect(await status()).toBe('revogada');
  });
});

describe('isolamento', () => {
  it('a ata não existe para outro condomínio', async () => {
    const { params } = await emAssinatura([ID.carlos]);
    for (const [rota, corpo] of [
      ['assembleiaAtaObter', undefined],
      ['assembleiaAtaSalvar', { conteudo: 'x' }],
      ['assembleiaAtaFinalizar', { signatarioUsuarioIds: [ID.beatriz] }],
    ] as const) {
      const r = await t.chamar(rota, 'beatriz', { condominio: ID.aurora, params, corpo });
      expect(r.statusCode, rota).toBe(404);
    }
  });
});
