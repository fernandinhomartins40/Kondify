/** Cotações e prestadores (PRD §10.8): convites, regra de aprovação e contrato. */
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import {
  CONSELHO,
  GESTAO,
  diaEmSaoPaulo,
  formatarCnpj,
  formatarDia,
  formatarReais,
  mascararCpf,
  somarDias,
  type Dia,
} from '@kondify/shared';
import type { Config } from '../config.js';
import type { Deps, MensagemEmail } from '../contexto.js';
import { falha } from '../http/erros.js';
import type { SaidaHandler } from '../http/registrar.js';
import { textoParaPdf } from './assembleiasDocumentos.js';
import { escHtml, layoutEmail } from './authEmail.js';
import { refsDeArquivos } from './comunidadeArquivos.js';
import { tem, type Quem as QuemBase } from './condominio.js';
import { gerarToken, hashCpf, hashToken } from './cripto.js';
import { lerConfiguracoes } from './financeiroBase.js';
import { criarDocumentoPdf, gerarPdf } from './financeiroPdf.js';

const {
  aprovacoes,
  condominios,
  contasAPagar,
  contratos,
  cotacaoConvites,
  cotacoes,
  documentoSignatarios,
  fornecedores,
  jobs,
  membros,
  planoContas,
  prestadores,
  propostas,
} = schema;

export interface Quem extends QuemBase {
  deps: Deps;
}

export type Cotacao = typeof cotacoes.$inferSelect;
export type Prestador = typeof prestadores.$inferSelect;
type Resposta = SaidaHandler<'cotacaoObter'>;

/**
 * `prestadores.documento` é obrigatório e único, mas quem é convidado ainda não o informou.
 * shortcut: até o cadastro, guarda este prefixo e o id. Trocar quando a coluna aceitar nulo.
 */
const PREFIXO_SEM_DOCUMENTO = 'convite:';
export const documentoPendente = (id: string) => `${PREFIXO_SEM_DOCUMENTO}${id}`;

/** CPF sempre mascarado; CNPJ é público. Vazio enquanto o cadastro não foi feito. */
export function mostrarDocumento(documento: string): string {
  if (documento.startsWith(PREFIXO_SEM_DOCUMENTO)) return '';
  return documento.length === 11 ? mascararCpf(documento) : formatarCnpj(documento);
}

/** O contrato da API não tem o campo `itens`: eles vão no fim da descrição. */
export function textoDoPedido(c: Pick<Cotacao, 'descricao' | 'itens'>): string {
  const itens = c.itens as { descricao: string; quantidade: number }[];
  if (!itens.length) return c.descricao;
  return [c.descricao, '', 'Itens:', ...itens.map((i) => `${i.quantidade} x ${i.descricao}`)].join(
    '\n',
  );
}

export async function comoCotacoes(tx: Transacao, linhas: Cotacao[]): Promise<Resposta[]> {
  if (!linhas.length) return [];
  const ids = linhas.map((c) => c.id);
  const convites = await tx
    .select({ c: cotacaoConvites, nome: prestadores.nome })
    .from(cotacaoConvites)
    .innerJoin(prestadores, eq(prestadores.id, cotacaoConvites.prestadorId))
    .where(inArray(cotacaoConvites.cotacaoId, ids))
    .orderBy(cotacaoConvites.id);
  const recebidas = await tx
    .select({ p: propostas, nome: prestadores.nome })
    .from(propostas)
    .innerJoin(prestadores, eq(prestadores.id, propostas.prestadorId))
    .where(inArray(propostas.cotacaoId, ids))
    .orderBy(propostas.valorCentavos, propostas.id);
  const refs = await refsDeArquivos(
    tx,
    linhas.flatMap((c) => c.anexos as string[]),
  );
  return linhas.map((c) => ({
    id: c.id,
    titulo: c.titulo,
    descricao: textoDoPedido(c),
    prazoResposta: c.prazoResposta,
    status: c.status as Resposta['status'],
    anexos: refs(c.anexos),
    convites: convites
      .filter((x) => x.c.cotacaoId === c.id)
      .map((x) => ({
        id: x.c.id,
        prestadorNome: x.nome,
        status: x.c.status as Resposta['convites'][number]['status'],
      })),
    propostas: recebidas
      .filter((x) => x.p.cotacaoId === c.id)
      .map(({ p, nome }) => ({
        id: p.id,
        prestadorNome: nome,
        valorCentavos: p.valorCentavos,
        prazoDias: p.prazoDias,
        validade: p.validade,
        condicoes: p.condicoes,
        status: p.status as Resposta['propostas'][number]['status'],
      })),
  }));
}

/** A trava enfileira propostas, escolha, aprovação e contratação da mesma cotação. */
export async function travarCotacao(tx: Transacao, id: string): Promise<Cotacao> {
  const [c] = await tx.select().from(cotacoes).where(eq(cotacoes.id, id)).for('update');
  if (!c) throw falha('nao_encontrado');
  return c;
}

export function exigirAberta(c: Cotacao, agora: Date): void {
  if (c.status !== 'aberta' || c.prazoResposta < diaEmSaoPaulo(agora))
    throw falha('estado_invalido', 'O prazo para respostas desta cotação terminou.');
}

/* ------------------------------------------------------------------ convites */

/** Fim do último dia do prazo, em São Paulo (sem horário de verão desde 2019). */
const fimDoDia = (dia: Dia) => new Date(`${somarDias(dia, 1)}T00:00:00-03:00`);

function emailCotacao(d: {
  para: string;
  condominio: string;
  titulo: string;
  prazo: Dia;
  link: string;
}): MensagemEmail {
  const assunto = 'Kondify: pedido de cotação';
  const frase = `O condomínio ${d.condominio} convidou você para responder à cotação "${d.titulo}" até ${formatarDia(d.prazo)}.`;
  return {
    para: d.para,
    assunto,
    html: layoutEmail(
      assunto,
      `<p>${escHtml(frase)}</p>
<p><a href="${escHtml(d.link)}" style="display:inline-block;background:#1d4ed8;color:#fff;padding:12px 18px;border-radius:6px;text-decoration:none">Ver e responder</a></p>`,
    ),
    texto: `${frase}\n${d.link}`,
  };
}

/**
 * Cria ou refaz o convite e pede o e-mail na mesma transação. Só quem ainda não tem conta recebe
 * um token; quem já tem entra com a própria senha, e o link não serve para mais nada.
 */
export async function convidar(
  tx: Transacao,
  config: Config,
  c: Cotacao,
  p: Prestador,
  agora: Date,
): Promise<void> {
  const token = gerarToken(32);
  const dados = {
    tokenHash: hashToken(config, token),
    status: 'enviado',
    expiraEm: fimDoDia(c.prazoResposta),
  };
  const [convite] = await tx
    .insert(cotacaoConvites)
    .values({
      ...dados,
      condominioId: c.condominioId,
      cotacaoId: c.id,
      prestadorId: p.id,
      criadoEm: agora,
    })
    .onConflictDoUpdate({
      target: [cotacaoConvites.cotacaoId, cotacaoConvites.prestadorId],
      set: dados,
      // Quem já respondeu não volta para "enviado".
      setWhere: ne(cotacaoConvites.status, 'respondido'),
    })
    .returning({ id: cotacaoConvites.id });
  if (!convite) throw falha('conflito', 'Este prestador já respondeu à cotação.');
  const [cond] = await tx
    .select({ nome: condominios.nomeFantasia })
    .from(condominios)
    .where(eq(condominios.id, c.condominioId));
  await tx.insert(jobs).values({
    tipo: 'email.enviar',
    condominioId: c.condominioId,
    executarEm: agora,
    payload: {
      ...emailCotacao({
        para: p.email,
        condominio: cond!.nome,
        titulo: c.titulo,
        prazo: c.prazoResposta,
        link: p.usuarioId ? `${config.appUrl}/p` : `${config.appUrl}/prestador/convite/${token}`,
      }),
    },
  });
}

/* ----------------------------------------------------------------- aprovação */

/** Mesma regra da §7.6: 0 = até o limite, basta a gestão; senão, quantos conselheiros. */
export async function aprovacoesExigidas(ctx: Quem, valorCentavos: number): Promise<number> {
  const { aprovacao } = await lerConfiguracoes(ctx.tx, ctx.condominio.id);
  if (valorCentavos <= aprovacao.valorLimiteCentavos) return 0;
  if (!aprovacao.maioriaDoConselho) return aprovacao.aprovacoesNecessarias;
  const conselheiros = await ctx.tx
    .selectDistinct({ id: membros.usuarioId })
    .from(membros)
    .where(and(eq(membros.papel, 'conselheiro'), eq(membros.ativo, true)));
  return Math.floor(conselheiros.length / 2) + 1;
}

/** Ninguém aprova a própria proposta (PRD §7.6). */
function recusarPropriaProposta(ctx: Quem, p: Prestador, doConselho: boolean): void {
  const pessoaFisica = p.documento.length === 11;
  if (doConselho && pessoaFisica && !ctx.usuario.cpfHash)
    throw falha(
      'proibido',
      'O prestador é pessoa física e o seu cadastro não tem CPF. Outro conselheiro precisa decidir.',
    );
  if (
    p.usuarioId === ctx.usuario.id ||
    (pessoaFisica && hashCpf(ctx.deps.config, p.documento) === ctx.usuario.cpfHash)
  )
    throw falha('proibido', 'Você é o prestador desta proposta e não pode aprová-la.');
}

/** Registra a aprovação e diz se ela foi a última que faltava. Conta pessoas, não vínculos. */
export async function aprovar(
  ctx: Quem,
  c: Cotacao,
  escolhida: { valorCentavos: number; prestador: Prestador },
  comentario: string | undefined,
): Promise<boolean> {
  const exigidas = await aprovacoesExigidas(ctx, escolhida.valorCentavos);
  const doConselho = exigidas > 0;
  const papeis = doConselho ? CONSELHO : GESTAO;
  if (!tem(ctx, papeis))
    throw falha(
      'proibido',
      doConselho
        ? 'Esta proposta passa do limite: só o conselho pode aprovar.'
        : 'Proposta dentro do limite: quem aprova é o síndico.',
    );
  recusarPropriaProposta(ctx, escolhida.prestador, doConselho);
  const anteriores = await ctx.tx
    .selectDistinct({ usuarioId: membros.usuarioId })
    .from(aprovacoes)
    .innerJoin(membros, eq(membros.id, aprovacoes.membroId))
    .where(eq(aprovacoes.cotacaoId, c.id));
  if (anteriores.some((a) => a.usuarioId === ctx.usuario.id))
    throw falha('conflito', 'Você já aprovou esta escolha.');
  const [membro] = await ctx.tx
    .select({ id: membros.id })
    .from(membros)
    .where(
      and(
        eq(membros.usuarioId, ctx.usuario.id),
        eq(membros.ativo, true),
        inArray(membros.papel, [...papeis]),
      ),
    )
    .limit(1);
  if (!membro) throw falha('proibido');
  await ctx.tx.insert(aprovacoes).values({
    condominioId: ctx.condominio.id,
    cotacaoId: c.id,
    membroId: membro.id,
    decisao: 'aprovada',
    comentario: comentario || null,
    em: ctx.agora,
  });
  return anteriores.length + 1 >= exigidas;
}

/* --------------------------------------------------------------- contratação */

async function fornecedorDo(ctx: Quem, p: Prestador): Promise<string> {
  const [novo] = await ctx.tx
    .insert(fornecedores)
    .values({
      condominioId: ctx.condominio.id,
      nome: p.nome,
      documento: p.documento,
      email: p.email,
      telefone: p.telefone,
      criadoEm: ctx.agora,
    })
    .onConflictDoNothing({ target: [fornecedores.condominioId, fornecedores.documento] })
    .returning({ id: fornecedores.id });
  if (novo) return novo.id;
  const [existente] = await ctx.tx
    .select({ id: fornecedores.id })
    .from(fornecedores)
    .where(eq(fornecedores.documento, p.documento));
  return existente!.id;
}

/**
 * Cria o contrato (modelo simples, para assinatura) e a conta a pagar, uma única vez: quem chama
 * já travou a cotação. O pedido não traz a conta do plano nem o vencimento, então a conta nasce
 * como rascunho: nada é pago antes do envio e da aprovação normais (PRD §7.6).
 */
export async function contratar(
  ctx: Quem,
  c: Cotacao,
  proposta: typeof propostas.$inferSelect,
  p: Prestador,
) {
  const { tx } = ctx;
  const condominioId = ctx.condominio.id;
  const hoje = diaEmSaoPaulo(ctx.agora);
  if (!p.usuarioId) throw falha('estado_invalido', 'O prestador não tem mais conta no Kondify.');
  const [plano] = await tx
    .select({ id: planoContas.id })
    .from(planoContas)
    .where(
      and(
        eq(planoContas.natureza, 'despesa'),
        eq(planoContas.ativo, true),
        sql`${planoContas.paiId} is not null`,
      ),
    )
    // A conta padrão "Manutenção" (2.6) ou, sem ela, a primeira despesa.
    .orderBy(desc(sql`${planoContas.codigo} = '2.6'`), planoContas.codigo)
    .limit(1);
  if (!plano)
    throw falha('estado_invalido', 'Cadastre uma conta de despesa no plano de contas antes.');
  const [cond] = await tx
    .select({ nome: condominios.razaoSocial, cnpj: condominios.cnpj })
    .from(condominios)
    .where(eq(condominios.id, condominioId));
  const fornecedorId = await fornecedorDo(ctx, p);

  const titulo = textoParaPdf(`Contrato: ${c.titulo}`).slice(0, 200);
  const pdf = await gerarPdf(
    titulo,
    [
      `Contratante: ${cond!.nome}, CNPJ ${formatarCnpj(cond!.cnpj)}`,
      // O arquivo circula: o CPF não vai inteiro, e a assinatura identifica a pessoa.
      `Contratado: ${p.nome}, ${p.documento.length === 11 ? 'CPF' : 'CNPJ'} ${mostrarDocumento(p.documento)}`,
      'Objeto',
      ...textoDoPedido(c).split('\n'),
      `Valor total: ${formatarReais(proposta.valorCentavos)}`,
      `Prazo: ${proposta.prazoDias} dias, a partir de ${formatarDia(hoje)}`,
      `Condições: ${proposta.condicoes ?? 'nenhuma além das acima'}`,
    ].map((texto) => ({ texto: textoParaPdf(texto) })),
  );
  const documentoId = await criarDocumentoPdf(
    tx,
    ctx.deps.config.arquivosDir,
    condominioId,
    { titulo, pasta: 'contratos', visibilidade: 'conselho', criadoPor: ctx.usuario.id },
    pdf,
    ctx.agora,
  );
  await tx.insert(documentoSignatarios).values(
    [...new Set([ctx.usuario.id, p.usuarioId])].map((usuarioId) => ({
      condominioId,
      documentoId,
      usuarioId,
      criadoEm: ctx.agora,
    })),
  );
  const [contrato] = await tx
    .insert(contratos)
    .values({
      condominioId,
      titulo,
      fornecedorId,
      prestadorId: p.id,
      cotacaoId: c.id,
      inicio: hoje,
      fim: somarDias(hoje, proposta.prazoDias),
      status: 'aguardando_assinatura',
      documentoId,
      criadoEm: ctx.agora,
    })
    .returning({ id: contratos.id });
  const [conta] = await tx
    .insert(contasAPagar)
    .values({
      condominioId,
      fornecedorId,
      descricao: `Cotação: ${c.titulo}`.slice(0, 200),
      valorCentavos: proposta.valorCentavos,
      vencimento: somarDias(hoje, proposta.prazoDias),
      planoContaId: plano.id,
      status: 'rascunho',
      aprovacoesNecessarias: await aprovacoesExigidas(ctx, proposta.valorCentavos),
      cotacaoId: c.id,
      criadoPor: ctx.usuario.id,
      criadoEm: ctx.agora,
    })
    .returning({ id: contasAPagar.id });
  return { contratoId: contrato!.id, contaPagarId: conta!.id };
}

/** Proposta escolhida com o prestador dela. */
export async function propostaEscolhida(tx: Transacao, c: Cotacao) {
  const [r] = await tx
    .select({ proposta: propostas, prestador: prestadores })
    .from(propostas)
    .innerJoin(prestadores, eq(prestadores.id, propostas.prestadorId))
    .where(and(eq(propostas.id, c.propostaEscolhidaId!), eq(propostas.cotacaoId, c.id)));
  if (!r) throw falha('estado_invalido');
  return r;
}

export async function temAprovacoes(tx: Transacao, cotacaoId: string): Promise<boolean> {
  const [a] = await tx
    .select({ id: aprovacoes.id })
    .from(aprovacoes)
    .where(eq(aprovacoes.cotacaoId, cotacaoId))
    .limit(1);
  return !!a;
}
