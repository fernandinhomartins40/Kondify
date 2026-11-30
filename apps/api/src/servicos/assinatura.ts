/**
 * Assinatura eletrônica (PRD §9.5, D6): código de 6 dígitos por e-mail, aceite do hash, evidências
 * imutáveis, manifesto e verificação pública.
 *
 * O documento assinado nunca muda: o hash aceito é o do PDF original. Na última assinatura, o
 * sistema cria uma NOVA versão (documento com `versaoDe`) com o manifesto e o original anexado.
 * As assinaturas ficam no documento original: é ele que vale como "assinado por todos".
 */
import { randomBytes, randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import { PDFDocument } from 'pdf-lib';
import { schema, uuidv7, type Transacao } from '@kondify/db';
import type { Config } from '../config.js';
import type { MensagemEmail, UsuarioSessao } from '../contexto.js';
import { falha } from '../http/erros.js';
import { caminhoAbsoluto, sha256 } from './arquivos.js';
import {
  EM_SESSAO,
  avisarMoradores,
  exigirLimiteProcuracoes,
  exigirStatus,
  mudarStatus,
  proprietarios,
  travarAssembleia,
} from './assembleias.js';
import { formatarDataHora } from './assembleiasDocumentos.js';
import { auditar, type Origem } from './auditoria.js';
import { cpfMascarado } from './auth.js';
import { escHtml } from './authEmail.js';
import { hashToken, iguaisSeguro } from './cripto.js';
import { criarDocumentoPdf, gerarPdf, type LinhaPdf } from './financeiroPdf.js';
import { enfileirarNotificacao } from './notificar.js';

const {
  arquivos,
  assembleias,
  assinaturas,
  codigosAssinatura,
  condominios,
  documentoSignatarios,
  documentos,
  procuracoes,
  usuarios,
} = schema;

type Documento = typeof documentos.$inferSelect;

export const VALIDADE_CODIGO_MS = 10 * 60_000;
const MAX_TENTATIVAS = 5;

/** Gravadas em `assinaturas.evidencias`, que é imutável (trigger e REVOKE da migração 0001). */
interface Evidencias {
  usuarioId: string;
  nome: string;
  email: string;
  cpfMascarado: string | null;
  ip: string | null;
  porta: number | null;
  userAgent: string | null;
  /** Hora do servidor. */
  assinadoEm: string;
  hashSha256: string;
  metodo: 'codigo_email';
  doisFatores: boolean;
  aceite: string;
}

export interface Signatario {
  usuario: UsuarioSessao;
  origem: Origem;
  userAgent: string | null;
}

/* ------------------------------------------------------------ integridade */

/** O arquivo guardado ainda tem o hash esperado? Arquivo ausente também conta como alterado. */
async function arquivoIntegro(
  arquivosDir: string,
  caminho: string,
  hash: string,
): Promise<Buffer | null> {
  try {
    const conteudo = await readFile(caminhoAbsoluto(arquivosDir, caminho));
    return sha256(conteudo) === hash ? conteudo : null;
  } catch {
    return null;
  }
}

/**
 * Trava (assembleia, depois documento) e confere se o usuário ainda pode assinar: o documento é a
 * versão atual, o arquivo está intacto e a ata ou a procuração está na fase de assinatura.
 */
async function prepararDocumento(
  tx: Transacao,
  config: Config,
  documentoId: string,
  usuarioId: string,
) {
  const [antes] = await tx.select().from(documentos).where(eq(documentos.id, documentoId));
  if (!antes) throw falha('nao_encontrado');
  const [ata] = await tx
    .select({ id: assembleias.id })
    .from(assembleias)
    .where(eq(assembleias.ataDocumentoId, documentoId));
  const [daProcuracao] = await tx
    .select({ id: procuracoes.id, assembleiaId: procuracoes.assembleiaId })
    .from(procuracoes)
    .where(and(eq(procuracoes.arquivoId, antes.arquivoId), eq(procuracoes.tipo, 'digital')));
  const assembleiaId = ata?.id ?? daProcuracao?.assembleiaId;
  const assembleia = assembleiaId ? await travarAssembleia(tx, assembleiaId, 'exclusiva') : null;
  const [doc] = await tx
    .select()
    .from(documentos)
    .where(eq(documentos.id, documentoId))
    .for('no key update');

  const [signatario] = await tx
    .select({ id: documentoSignatarios.id })
    .from(documentoSignatarios)
    .where(
      and(
        eq(documentoSignatarios.documentoId, documentoId),
        eq(documentoSignatarios.usuarioId, usuarioId),
      ),
    );
  if (!doc || !signatario) throw falha('nao_encontrado');
  const [feita] = await tx
    .select({ id: assinaturas.id })
    .from(assinaturas)
    .where(and(eq(assinaturas.documentoId, documentoId), eq(assinaturas.usuarioId, usuarioId)));
  if (feita) throw falha('conflito', 'Você já assinou este documento.');

  const SUBSTITUIDO = 'Este documento foi substituído e não pode mais ser assinado.';
  const [novaVersao] = await tx
    .select({ id: documentos.id })
    .from(documentos)
    .where(eq(documentos.versaoDe, documentoId))
    .limit(1);
  if (novaVersao) throw falha('estado_invalido', SUBSTITUIDO);
  if (ata && (assembleia!.ataDocumentoId !== documentoId || !noFluxoDeAssinatura(assembleia!)))
    throw falha('estado_invalido', SUBSTITUIDO);

  let procuracao: typeof procuracoes.$inferSelect | null = null;
  if (daProcuracao) {
    const [p] = await tx
      .select()
      .from(procuracoes)
      .where(eq(procuracoes.id, daProcuracao.id))
      .for('update');
    procuracao = p!;
    const donos = (await proprietarios(tx, procuracao.unidadeId)).map((d) => d.id);
    if (procuracao.status !== 'pendente' || !donos.includes(procuracao.outorganteUsuarioId))
      throw falha('estado_invalido', 'Esta procuração não vale mais. Faça outra.');
    exigirStatus(
      assembleia!,
      ['convocada', ...EM_SESSAO],
      'A assembleia desta procuração já terminou.',
    );
    await exigirLimiteProcuracoes(tx, assembleia!, procuracao.procuradorUsuarioId!);
  }

  const [arquivo] = await tx
    .select({ caminho: arquivos.caminho })
    .from(arquivos)
    .where(eq(arquivos.id, doc.arquivoId));
  const conteudo =
    arquivo && (await arquivoIntegro(config.arquivosDir, arquivo.caminho, doc.hashSha256));
  if (!conteudo)
    throw falha('conflito', 'O arquivo deste documento foi alterado e não pode ser assinado.');
  return { doc, conteudo, assembleia, ehAta: !!ata, procuracao };
}

const noFluxoDeAssinatura = (a: { status: string }) => a.status === 'ata_em_assinatura';

/* ----------------------------------------------------------------- código */

/** O hash amarra o código ao pedido, ao documento, ao conteúdo e à pessoa. */
const hashCodigo = (
  config: Config,
  c: { id: string; usuarioId: string },
  doc: Documento,
  codigo: string,
) => hashToken(config, ['assinatura', c.id, c.usuarioId, doc.id, doc.hashSha256, codigo].join(':'));

/** Cria um código novo, invalida os anteriores e devolve o texto só para o e-mail. */
export async function criarCodigo(
  tx: Transacao,
  config: Config,
  documentoId: string,
  usuarioId: string,
  lerAgora: () => Date,
) {
  const { doc } = await prepararDocumento(tx, config, documentoId, usuarioId);
  const agora = lerAgora();
  await tx
    .update(codigosAssinatura)
    .set({ usadoEm: agora })
    .where(
      and(
        eq(codigosAssinatura.documentoId, doc.id),
        eq(codigosAssinatura.usuarioId, usuarioId),
        isNull(codigosAssinatura.usadoEm),
      ),
    );
  const id = uuidv7();
  const codigo = String(randomInt(1_000_000)).padStart(6, '0');
  const expiraEm = new Date(agora.getTime() + VALIDADE_CODIGO_MS);
  await tx.insert(codigosAssinatura).values({
    id,
    condominioId: doc.condominioId,
    documentoId: doc.id,
    usuarioId,
    hash: hashCodigo(config, { id, usuarioId }, doc, codigo),
    expiraEm,
    criadoEm: agora,
  });
  return { codigo, expiraEm, titulo: doc.titulo };
}

export function mascararEmail(email: string): string {
  const [nome = '', dominio = ''] = email.split('@');
  return `${nome.slice(0, 2)}***@${dominio}`;
}

export function emailCodigo(d: {
  para: string;
  nome: string;
  titulo: string;
  codigo: string;
}): MensagemEmail {
  const assunto = 'Kondify: seu código de assinatura';
  const aviso =
    'Ele vale por 10 minutos e só pode ser usado uma vez. Não passe este código para ninguém.';
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${assunto}</title></head>
<body style="font-family:system-ui,sans-serif;background:#f6f7f9;margin:0;padding:24px;color:#1f2933">
<div style="max-width:520px;margin:0 auto;background:#fff;border-radius:8px;padding:24px">
<p style="font-weight:700;font-size:20px;margin:0 0 16px">Kondify</p>
<p>Olá, ${escHtml(d.nome)}.</p>
<p>Este é o código para assinar o documento "${escHtml(d.titulo)}":</p>
<p style="font-size:28px;font-weight:700;letter-spacing:6px">${d.codigo}</p>
<p>${aviso} Se não foi você que pediu, troque sua senha.</p>
</div></body></html>`;
  const texto = `Olá, ${d.nome}.\n\nCódigo para assinar o documento "${d.titulo}": ${d.codigo}\n\n${aviso} Se não foi você que pediu, troque sua senha.`;
  return { para: d.para, assunto, html, texto };
}

/* ------------------------------------------------------------- assinatura */

const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** 16 caracteres (80 bits), sem letras e números parecidos. O alfabeto tem 32 símbolos. */
function gerarCodigoVerificacao(): string {
  const letras = [...randomBytes(16)].map((b) => ALFABETO[b & 31]).join('');
  return letras.match(/.{4}/g)!.join('-');
}

/**
 * Confere o código e assina. Código errado, vencido ou já usado devolve o motivo em vez de lançar
 * erro: a tentativa precisa ficar gravada.
 */
export async function assinarDocumento(
  tx: Transacao,
  config: Config,
  documentoId: string,
  quem: Signatario,
  entrada: { codigo: string; hashSha256: string },
  lerAgora: () => Date,
): Promise<'errado' | 'sem_codigo' | typeof assinaturas.$inferSelect> {
  const u = quem.usuario;
  const alvo = await prepararDocumento(tx, config, documentoId, u.id);
  const { doc } = alvo;
  const agora = lerAgora();
  if (entrada.hashSha256 !== doc.hashSha256)
    throw falha(
      'conflito',
      'Este não é o documento atual. Abra de novo e confira antes de assinar.',
    );
  const auditarDoc = (acao: string, depois: Record<string, unknown>) =>
    auditar(
      tx,
      {
        condominioId: doc.condominioId,
        usuarioId: u.id,
        acao,
        entidade: 'documento',
        entidadeId: doc.id,
        depois,
        origem: quem.origem,
      },
      agora,
    );

  const [c] = await tx
    .select()
    .from(codigosAssinatura)
    .where(
      and(
        eq(codigosAssinatura.documentoId, doc.id),
        eq(codigosAssinatura.usuarioId, u.id),
        isNull(codigosAssinatura.usadoEm),
      ),
    )
    .orderBy(desc(codigosAssinatura.criadoEm), desc(codigosAssinatura.id))
    .limit(1)
    .for('update');
  if (!c || c.expiraEm <= agora || c.tentativas >= MAX_TENTATIVAS) return 'sem_codigo';
  if (!iguaisSeguro(c.hash, hashCodigo(config, c, doc, entrada.codigo))) {
    const tentativas = c.tentativas + 1;
    await tx.update(codigosAssinatura).set({ tentativas }).where(eq(codigosAssinatura.id, c.id));
    await auditarDoc('documento.codigo_errado', { tentativas });
    return 'errado';
  }
  await tx.update(codigosAssinatura).set({ usadoEm: agora }).where(eq(codigosAssinatura.id, c.id));

  const evidencias: Evidencias = {
    usuarioId: u.id,
    nome: u.nome,
    email: u.email,
    cpfMascarado: cpfMascarado(config, u),
    ip: quem.origem.ip,
    porta: quem.origem.porta,
    userAgent: quem.userAgent?.slice(0, 300) ?? null,
    assinadoEm: agora.toISOString(),
    hashSha256: doc.hashSha256,
    metodo: 'codigo_email',
    doisFatores: !!u.sessaoDoisFatoresEm,
    aceite: `Li e concordo com o documento de hash ${doc.hashSha256}.`,
  };
  const [assinatura] = await tx
    .insert(assinaturas)
    .values({
      condominioId: doc.condominioId,
      documentoId: doc.id,
      usuarioId: u.id,
      evidencias,
      codigoVerificacao: gerarCodigoVerificacao(),
      assinadoEm: agora,
    })
    .returning();
  // A partir da primeira assinatura, o banco recusa mudar o hash ou o arquivo.
  if (!doc.assinado)
    await tx.update(documentos).set({ assinado: true }).where(eq(documentos.id, doc.id));
  await auditarDoc('documento.assinado', { assinaturaId: assinatura!.id, metodo: 'codigo_email' });

  const { feitas, faltam } = await situacao(tx, doc.id);
  if (faltam.length === 0) {
    const versaoId = await criarManifesto(tx, config, alvo, feitas, agora);
    await auditarDoc('documento.assinado_por_todos', { versaoComManifesto: versaoId });
    await concluir(tx, alvo, agora);
  }
  return assinatura!;
}

/** Quem já assinou e quem falta. */
async function situacao(tx: Transacao, documentoId: string) {
  const feitas = await tx
    .select()
    .from(assinaturas)
    .where(eq(assinaturas.documentoId, documentoId))
    .orderBy(asc(assinaturas.assinadoEm), asc(assinaturas.id));
  const signatarios = await tx
    .select({ usuarioId: documentoSignatarios.usuarioId })
    .from(documentoSignatarios)
    .where(eq(documentoSignatarios.documentoId, documentoId));
  const quem = new Set(feitas.map((f) => f.usuarioId));
  return { feitas, signatarios, faltam: signatarios.filter((s) => !quem.has(s.usuarioId)) };
}

/** Nomes de quem ainda não assinou. */
export async function signatariosPendentes(tx: Transacao, documentoId: string): Promise<string[]> {
  const linhas = await tx
    .select({ nome: usuarios.nome })
    .from(documentoSignatarios)
    .innerJoin(usuarios, eq(usuarios.id, documentoSignatarios.usuarioId))
    .leftJoin(
      assinaturas,
      and(
        eq(assinaturas.documentoId, documentoSignatarios.documentoId),
        eq(assinaturas.usuarioId, documentoSignatarios.usuarioId),
      ),
    )
    .where(and(eq(documentoSignatarios.documentoId, documentoId), isNull(assinaturas.id)))
    .orderBy(asc(usuarios.nome));
  return linhas.map((l) => l.nome);
}

type Alvo = Awaited<ReturnType<typeof prepararDocumento>>;

/**
 * Nova versão com o manifesto e o PDF original anexado, byte a byte, para qualquer um conferir o
 * hash. O manifesto não leva e-mail, IP nem navegador: a ata é pública no condomínio.
 */
async function criarManifesto(
  tx: Transacao,
  config: Config,
  { doc, conteudo, ehAta, procuracao }: Alvo,
  feitas: (typeof assinaturas.$inferSelect)[],
  agora: Date,
): Promise<string> {
  const linhas: LinhaPdf[] = [
    { texto: `Documento: ${doc.titulo}` },
    { texto: `SHA-256 do PDF assinado: ${doc.hashSha256}` },
    {
      texto:
        'O PDF assinado está anexado a este arquivo (documento-assinado.pdf). As assinaturas valem para ele.',
    },
    { texto: `Confira em ${config.appUrl}/verificar com qualquer um dos códigos abaixo.` },
    { texto: '' },
    ...feitas.flatMap((f): LinhaPdf[] => {
      const e = f.evidencias as Evidencias;
      return [
        { texto: e.nome, destaque: true },
        { texto: `CPF: ${e.cpfMascarado ?? 'não informado'}` },
        { texto: `Assinado em ${formatarDataHora(f.assinadoEm)} (horário de Brasília)` },
        { texto: 'Assinatura eletrônica com código de uso único enviado por e-mail' },
        { texto: e.aceite },
        { texto: `Código de verificação: ${f.codigoVerificacao}` },
        { texto: '' },
      ];
    }),
  ];
  const manifesto = await PDFDocument.load(await gerarPdf('Manifesto de assinaturas', linhas));
  // Só abre PDF gerado pelo próprio sistema: um PDF enviado poderia travar o servidor. Nele, o
  // manifesto vai sozinho, com o original anexado.
  const gerado = ehAta || procuracao;
  const final = gerado ? await PDFDocument.load(conteudo) : manifesto;
  if (gerado)
    for (const p of await final.copyPages(manifesto, manifesto.getPageIndices())) final.addPage(p);
  await final.attach(conteudo, 'documento-assinado.pdf', {
    mimeType: 'application/pdf',
    description: `SHA-256 ${doc.hashSha256}`,
  });
  const id = await criarDocumentoPdf(
    tx,
    config.arquivosDir,
    doc.condominioId,
    {
      titulo: `${doc.titulo} (com manifesto de assinaturas)`,
      pasta: doc.pasta,
      visibilidade: doc.visibilidade,
      versao: doc.versao + 1,
      versaoDe: doc.id,
      criadoPor: doc.criadoPor,
    },
    Buffer.from(await final.save()),
    agora,
  );
  await tx.update(documentos).set({ assinado: true }).where(eq(documentos.id, id));
  return id;
}

/** Efeito da última assinatura: conclui a ata ou passa a valer a procuração. */
async function concluir(tx: Transacao, { assembleia, ehAta, procuracao }: Alvo, agora: Date) {
  if (ehAta) {
    await mudarStatus(tx, assembleia!, 'concluida', agora);
    await avisarMoradores(
      tx,
      assembleia!,
      'ata',
      {
        titulo: 'Ata da assembleia publicada',
        corpo: 'A ata de uma assembleia do seu condomínio foi assinada e publicada no Kondify.',
      },
      agora,
    );
  }
  if (procuracao) {
    await tx.update(procuracoes).set({ status: 'valida' }).where(eq(procuracoes.id, procuracao.id));
    await enfileirarNotificacao(
      tx,
      [
        {
          condominioId: procuracao.condominioId,
          chave: `procuracao:${procuracao.id}:valida:${procuracao.procuradorUsuarioId!}`,
          usuarioId: procuracao.procuradorUsuarioId!,
          categoria: 'assembleia',
          titulo: 'Você recebeu uma procuração',
          corpo: 'Uma unidade deu a você uma procuração para a assembleia. Veja no Kondify.',
        },
      ],
      agora,
    );
  }
}

/* ------------------------------------------------------------ verificação */

/**
 * Verificação pública. Só é válido se todos assinaram, se todas as assinaturas são do hash atual e
 * se os arquivos guardados (o original e a versão com manifesto) continuam iguais.
 */
export async function lerVerificacao(tx: Transacao, codigo: string) {
  const [linha] = await tx
    .select({
      doc: documentos,
      caminho: arquivos.caminho,
      condominio: condominios.nomeFantasia,
    })
    .from(assinaturas)
    .innerJoin(documentos, eq(documentos.id, assinaturas.documentoId))
    .innerJoin(arquivos, eq(arquivos.id, documentos.arquivoId))
    .innerJoin(condominios, eq(condominios.id, documentos.condominioId))
    .where(eq(assinaturas.codigoVerificacao, codigo));
  if (!linha) return null;
  const [manifesto] = await tx
    .select({ hash: documentos.hashSha256, caminho: arquivos.caminho })
    .from(documentos)
    .innerJoin(arquivos, eq(arquivos.id, documentos.arquivoId))
    .where(and(eq(documentos.versaoDe, linha.doc.id), eq(documentos.assinado, true)))
    .orderBy(desc(documentos.versao))
    .limit(1);
  return { ...linha, manifesto, ...(await situacao(tx, linha.doc.id)) };
}

/** Lê os arquivos fora da transação. */
export async function responderVerificacao(
  config: Config,
  v: NonNullable<Awaited<ReturnType<typeof lerVerificacao>>>,
) {
  const { doc, feitas, signatarios, faltam, manifesto } = v;
  const evidencias = feitas.map((f) => f.evidencias as Evidencias);
  const valido =
    doc.assinado &&
    signatarios.length > 0 &&
    faltam.length === 0 &&
    evidencias.every((e) => e.hashSha256 === doc.hashSha256) &&
    !!manifesto &&
    !!(await arquivoIntegro(config.arquivosDir, v.caminho, doc.hashSha256)) &&
    !!(await arquivoIntegro(config.arquivosDir, manifesto.caminho, manifesto.hash));
  return {
    valido,
    titulo: doc.titulo,
    hashSha256: doc.hashSha256,
    condominio: v.condominio,
    signatarios: feitas.map((f, i) => ({
      nome: evidencias[i]!.nome,
      cpfMascarado: evidencias[i]!.cpfMascarado,
      assinadoEm: f.assinadoEm.toISOString(),
      metodo: evidencias[i]!.metodo,
    })),
  };
}
