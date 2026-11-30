/** Documentos da assembleia que vão para assinatura: ata e procuração digital (PRD §9.3 e §9.4). */
import { asc, eq } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { FUSO, formatarCnpj, fracaoEmMilionesimos } from '@kondify/shared';
import { falha } from '../http/erros.js';
import {
  listarPresencas,
  type Assembleia,
  type ItemAssembleia,
  type Resultado,
} from './assembleias.js';
import { simOuNao } from './assembleiasApuracao.js';
import { criarDocumentoPdf, gerarPdf, type LinhaPdf } from './financeiroPdf.js';
import { rotuloUnidade } from './unidades.js';

const { assembleiaItens, blocos, condominios, documentoSignatarios, documentos, unidades } = schema;

export const formatarDataHora = (d: Date) =>
  new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: FUSO })
    .format(d)
    .replace(',', ' às');

const TROCAS: [RegExp, string][] = [
  [/\r\n?/g, '\n'],
  [/\t/g, '  '],
  [/[–—−]/g, '-'],
  [/[“”„]/g, '"'],
  [/[‘’]/g, "'"],
  [/…/g, '...'],
  [/•/g, '-'],
  [/[\u200b-\u200d\u2060\ufeff]/g, ''],
];

/**
 * O PDF só tem letras latinas, e o gerador troca o resto por "?". Num documento assinado, isso
 * mudaria o texto sem ninguém ver: troca o que tem equivalente e recusa o que não tem.
 */
export function textoParaPdf(texto: string): string {
  let t = texto.normalize('NFC');
  for (const [de, para] of TROCAS) t = t.replace(de, para);
  const ruim = /[^\n\x20-\x7e\xa0-\xff]/u.exec(t);
  if (ruim)
    throw falha(
      'validacao',
      `O texto tem um caractere que não pode ir para o PDF: "${ruim[0]}". Remova e tente de novo.`,
    );
  return t;
}

/** Gera o PDF, cria o documento e define quem assina. */
async function criarParaAssinar(
  tx: Transacao,
  d: {
    arquivosDir: string;
    condominioId: string;
    documento: Parameters<typeof criarDocumentoPdf>[3];
    linhas: LinhaPdf[];
    signatarios: string[];
    agora: Date;
  },
) {
  const titulo = textoParaPdf(d.documento.titulo);
  const pdf = await gerarPdf(
    titulo,
    d.linhas.map((l) => ({ ...l, texto: textoParaPdf(l.texto) })),
  );
  const id = await criarDocumentoPdf(
    tx,
    d.arquivosDir,
    d.condominioId,
    { ...d.documento, titulo },
    pdf,
    d.agora,
  );
  await tx.insert(documentoSignatarios).values(
    d.signatarios.map((usuarioId) => ({
      condominioId: d.condominioId,
      documentoId: id,
      usuarioId,
      criadoEm: d.agora,
    })),
  );
  const [doc] = await tx.select().from(documentos).where(eq(documentos.id, id));
  return doc!;
}

async function obterCondominio(tx: Transacao, id: string) {
  const [c] = await tx
    .select({ nome: condominios.razaoSocial, cnpj: condominios.cnpj })
    .from(condominios)
    .where(eq(condominios.id, id));
  return `${c!.nome}, CNPJ ${formatarCnpj(c!.cnpj)}`;
}

/* -------------------------------------------------------------- procuração */

/** Documento da procuração digital, com o outorgante como único signatário. Devolve o arquivo. */
export async function criarProcuracaoDigital(
  tx: Transacao,
  d: {
    arquivosDir: string;
    assembleia: Assembleia;
    unidadeId: string;
    outorgante: { id: string; nome: string };
    procuradorNome: string;
    agora: Date;
  },
): Promise<string> {
  const a = d.assembleia;
  const [u] = await tx
    .select({ bloco: blocos.nome, numero: unidades.numero })
    .from(unidades)
    .leftJoin(blocos, eq(blocos.id, unidades.blocoId))
    .where(eq(unidades.id, d.unidadeId));
  const unidade = rotuloUnidade(u!.bloco, u!.numero);
  const doc = await criarParaAssinar(tx, {
    arquivosDir: d.arquivosDir,
    condominioId: a.condominioId,
    documento: {
      titulo: `Procuração para a assembleia: ${unidade}`,
      pasta: 'outros',
      visibilidade: 'gestao',
      criadoPor: d.outorgante.id,
    },
    linhas: [
      { texto: await obterCondominio(tx, a.condominioId) },
      { texto: '' },
      {
        texto:
          `Eu, ${d.outorgante.nome}, proprietário(a) da unidade ${unidade}, nomeio ` +
          `${d.procuradorNome} meu(minha) procurador(a) para representar a unidade, registrar ` +
          `presença, falar e votar em todos os itens da pauta da assembleia "${a.titulo}" ` +
          `(${a.tipo}), marcada para ${formatarDataHora(a.dataHora)}.`,
      },
      { texto: '' },
      { texto: 'Vale só para esta assembleia e pode ser revogada no Kondify a qualquer momento.' },
    ],
    signatarios: [d.outorgante.id],
    agora: d.agora,
  });
  return doc.arquivoId;
}

/* --------------------------------------------------------------------- ata */

const QUORUM: Record<string, string> = {
  maioria_simples: 'maioria simples dos votos',
  maioria_absoluta: 'maioria absoluta do condomínio',
  dois_tercos: '2/3 do condomínio',
  unanimidade: 'unanimidade do condomínio',
};
const OPCAO: Record<string, string> = { sim: 'Sim', nao: 'Não', abstencao: 'Abstenção' };

function descreverQuorum(i: ItemAssembleia): string {
  const pb = i.quorumPersonalizadoPontosBase;
  if (i.quorum !== 'personalizado' || pb === null) return QUORUM[i.quorum] ?? i.quorum;
  const centesimos = String(pb % 100).padStart(2, '0');
  return `${Math.floor(pb / 100)},${centesimos}% do condomínio`;
}

function descreverDecisao(i: ItemAssembleia, r: Resultado): string {
  if (simOuNao(i.opcoes as string[])) return r.aprovado ? 'Aprovado' : 'Não aprovado';
  if (!r.aprovado) return 'Nenhuma opção atingiu o quórum';
  const eleita = r.porOpcao
    .filter((o) => o.opcao !== 'abstencao')
    .reduce((m, o) => (fracaoEmMilionesimos(o.peso) > fracaoEmMilionesimos(m.peso) ? o : m));
  return `Opção escolhida: ${OPCAO[eleita.opcao] ?? eleita.opcao}`;
}

const peso = (p: string) => p.replace('.', ',');

/** Resultado gravado na apuração, sem dizer quem votou em quê. */
async function linhasDaApuracao(tx: Transacao, assembleiaId: string): Promise<string[]> {
  const itens = await tx
    .select()
    .from(assembleiaItens)
    .where(eq(assembleiaItens.assembleiaId, assembleiaId))
    .orderBy(asc(assembleiaItens.ordem));
  return itens.flatMap((i) => {
    const r = i.resultado as Resultado | null;
    const titulo = `${i.ordem}. ${i.titulo} (quórum: ${descreverQuorum(i)})`;
    if (i.status !== 'encerrado' || !r) return [titulo, 'Não foi votado.', ''];
    return [
      titulo,
      `Resultado: ${descreverDecisao(i, r)}. Peso votante: ${peso(r.pesoTotalVotante)}.`,
      ...r.porOpcao.map(
        (o) => `- ${OPCAO[o.opcao] ?? o.opcao}: ${o.votos} voto(s), peso ${peso(o.peso)}`,
      ),
      '',
    ];
  });
}

/** Rascunho com presença, pauta e votos, para o síndico revisar. Linha com "# " é título. */
export async function rascunhoAta(tx: Transacao, a: Assembleia): Promise<string> {
  const presentes = await listarPresencas(tx, a.id);
  return [
    `# ${a.tipo}: ${a.titulo}`,
    await obterCondominio(tx, a.condominioId),
    `Início: ${formatarDataHora(a.dataHora)}. Modalidade: ${a.modalidade === 'hibrida' ? 'híbrida' : a.modalidade}.`,
    ...(a.convocadaEm ? [`Edital enviado em ${formatarDataHora(a.convocadaEm)}.`] : []),
    'Mesa: presidente (preencha) e secretário (preencha).',
    '',
    '# Presenças registradas',
    ...(presentes.length
      ? presentes.map((p) => `- ${p.unidadeRotulo}: ${p.nome} (peso ${peso(p.peso)})`)
      : ['Nenhuma presença registrada no sistema.']),
    '',
    '# Pauta e deliberações',
    ...(await linhasDaApuracao(tx, a.id)),
    '# Encerramento',
    'Nada mais havendo a tratar, a assembleia foi encerrada e esta ata foi lavrada.',
  ].join('\n');
}

/**
 * PDF da ata. A apuração gravada pelo sistema vai sempre no fim, para o texto editado não poder
 * mudar o resultado. Uma nova versão não altera a anterior.
 */
export async function criarAta(
  tx: Transacao,
  d: {
    arquivosDir: string;
    assembleia: Assembleia;
    conteudo: string;
    signatarios: string[];
    criadoPor: string;
    agora: Date;
  },
) {
  const a = d.assembleia;
  const [anterior] = a.ataDocumentoId
    ? await tx.select().from(documentos).where(eq(documentos.id, a.ataDocumentoId))
    : [];
  return criarParaAssinar(tx, {
    arquivosDir: d.arquivosDir,
    condominioId: a.condominioId,
    documento: {
      titulo: `Ata da ${a.tipo}: ${a.titulo}`,
      pasta: 'atas',
      // Quem assina precisa poder ler exatamente este PDF antes.
      visibilidade: 'publica',
      versao: (anterior?.versao ?? 0) + 1,
      versaoDe: anterior?.id ?? null,
      criadoPor: d.criadoPor,
    },
    linhas: [
      ...d.conteudo
        .split('\n')
        .map((l) => (l.startsWith('# ') ? { texto: l.slice(2), destaque: true } : { texto: l })),
      { texto: '' },
      { texto: 'Apuração registrada pelo sistema', destaque: true },
      ...(await linhasDaApuracao(tx, a.id)).map((texto) => ({ texto })),
    ],
    signatarios: d.signatarios,
    agora: d.agora,
  });
}
