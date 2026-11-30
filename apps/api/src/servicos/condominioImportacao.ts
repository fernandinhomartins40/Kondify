/**
 * Importação da administradora (PRD §6.3). `analisarImportacao` confere cada linha contra o
 * formato e o banco, sem gravar, e devolve `gravar`. A confirmação analisa de novo, com o
 * condomínio travado, e só grava se não houver nenhum erro.
 */
import { and, eq, inArray, ne } from 'drizzle-orm';
import { z } from 'zod';
import { schema, uuidv7, type Transacao } from '@kondify/db';
import {
  NATUREZAS_PLANO_CONTA,
  SUBTIPOS_MORADOR,
  TIPOS_CONTA_FINANCEIRA,
  TIPOS_UNIDADE,
  competenciaDoDia,
  diaEmSaoPaulo,
  ehCompetenciaValida,
  ehDiaValido,
  formatarDia,
  fracaoEmMilionesimos,
  lerReais,
  somarDias,
} from '@kondify/shared';
import {
  Email,
  FornecedorEntrada,
  FracaoIdeal,
  PlanoContaEntrada,
  Telefone,
  Texto,
  type ImportacaoPreviewEntrada,
} from '@kondify/shared/api';
import { falha } from '../http/erros.js';
import { ultimoVencimentoEmAtraso, type Quem } from './condominio.js';
import type { LinhaPlanilha } from './condominioPlanilha.js';
import { gerarToken } from './cripto.js';

const {
  blocos,
  cobrancaItens,
  cobrancas,
  competencias,
  contasFinanceiras,
  convites,
  fornecedores,
  lancamentos,
  planoContas,
  unidades,
} = schema;

export type TipoImportacao = z.infer<typeof ImportacaoPreviewEntrada>['tipo'];

export interface ErroLinha {
  linha: number;
  campo: string | null;
  mensagem: string;
}

type Acusar = (linha: number, campo: string | null, mensagem: string) => void;
type Gravar = () => Promise<Record<string, number>>;
interface Linha<T> {
  linha: number;
  dados: T;
}

/** Minúsculas, sem acento e com "_" no lugar do resto ("Fração ideal" = "fracao_ideal"). */
const normalizar = (t: string) =>
  t
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

/* ----------------------------------------------------------------- campos */

/** Converte o texto da célula; `null` vira erro com a mensagem. */
const campo = <T>(converter: (texto: string) => T | null, mensagem: string) =>
  z.string().transform((texto, ctx): T => {
    const v = converter(texto);
    if (v !== null) return v;
    ctx.addIssue({ code: 'custom', message: mensagem });
    return z.NEVER;
  });

const opcao = <const T extends readonly [string, ...string[]]>(valores: T) =>
  z.preprocess((v) => (typeof v === 'string' ? normalizar(v) : v), z.enum(valores));

const comPonto = (v: unknown) => (typeof v === 'string' ? v.replace(',', '.') : v);

/** AAAA-MM-DD, DD/MM/AAAA ou o número de série das datas do Excel. */
function lerDia(texto: string): string | null {
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(texto);
  if (br) texto = `${br[3]}-${br[2]!.padStart(2, '0')}-${br[1]!.padStart(2, '0')}`;
  const serie = /^(\d{5})(,\d+)?$/.exec(texto);
  if (serie) return somarDias('1899-12-30', Number(serie[1]));
  return ehDiaValido(texto) ? texto : null;
}

function lerCompetencia(texto: string): string | null {
  const br = /^(\d{1,2})\/(\d{4})$/.exec(texto);
  if (br) texto = `${br[2]}-${br[1]!.padStart(2, '0')}`;
  if (ehCompetenciaValida(texto)) return texto;
  const dia = lerDia(texto);
  return dia && competenciaDoDia(dia);
}

const Dinheiro = campo(lerReais, 'Valor inválido (ex.: 1234,56).');
const Positivo = Dinheiro.refine((v) => v > 0, 'O valor precisa ser maior que zero.');
const DiaCelula = campo(lerDia, 'Data inválida (use DD/MM/AAAA).');
const CompetenciaCelula = campo(lerCompetencia, 'Competência inválida (use MM/AAAA).');

const UnidadeMorador = z.object({
  bloco: Texto(60).optional(),
  numero: Texto(20),
  tipo: opcao(TIPOS_UNIDADE),
  fracao_ideal: z.preprocess(comPonto, FracaoIdeal),
  area_m2: z
    .preprocess(comPonto, z.string().regex(/^\d{1,6}(\.\d{1,2})?$/, 'Área inválida.'))
    .optional(),
  nome: Texto(120).optional(),
  email: Email.optional(),
  telefone: Telefone.optional(),
  perfil: opcao(SUBTIPOS_MORADOR).optional(),
});
const SaldoInicial = z.object({
  conta: Texto(100),
  tipo: opcao(TIPOS_CONTA_FINANCEIRA),
  data: DiaCelula,
  saldo: Dinheiro,
});
const CobrancaAtrasada = z.object({
  bloco: Texto(60).optional(),
  numero: Texto(20),
  competencia: CompetenciaCelula,
  valor: Positivo,
  vencimento: DiaCelula,
});
const CobrancaAberta = CobrancaAtrasada.extend({ nosso_numero: Texto(40).optional() });
const Fornecedor = FornecedorEntrada.pick({
  nome: true,
  documento: true,
  email: true,
  telefone: true,
});
const PlanoConta = z.object({
  codigo: PlanoContaEntrada.shape.codigo,
  nome: PlanoContaEntrada.shape.nome,
  natureza: opcao(NATUREZAS_PLANO_CONTA),
});

/* ---------------------------------------------------------------- gravação */

/** Grava em blocos: o Postgres aceita até 65 mil parâmetros por comando. */
async function emLotes<T>(itens: T[], inserir: (lote: T[]) => PromiseLike<unknown>) {
  for (let i = 0; i < itens.length; i += 1000) await inserir(itens.slice(i, i + 1000));
}

const chaveUnidade = (bloco: string | null | undefined, numero: string) =>
  JSON.stringify([bloco?.toLowerCase() ?? null, numero.toLowerCase()]);

async function unidadesPorChave(tx: Transacao): Promise<Map<string, string>> {
  const linhas = await tx
    .select({ id: unidades.id, numero: unidades.numero, bloco: blocos.nome })
    .from(unidades)
    .leftJoin(blocos, eq(blocos.id, unidades.blocoId));
  return new Map(linhas.map((u) => [chaveUnidade(u.bloco, u.numero), u.id]));
}

async function prepararUnidades(
  ctx: Quem,
  linhas: Linha<z.infer<typeof UnidadeMorador>>[],
  acusar: Acusar,
): Promise<Gravar> {
  const { tx } = ctx;
  const condominioId = ctx.condominio.id;
  const existentes = await unidadesPorChave(tx);
  const atuais = await tx.select().from(blocos);
  const blocoIds = new Map(atuais.map((b) => [b.nome.toLowerCase(), b.id]));
  let ordem = Math.max(-1, ...atuais.map((b) => b.ordem));
  const novosBlocos: (typeof blocos.$inferInsert)[] = [];
  const novas = new Map<string, typeof unidades.$inferInsert & { id: string }>();
  const novosConvites: (typeof convites.$inferInsert)[] = [];
  const pessoas = new Set<string>();

  for (const { linha, dados: d } of linhas) {
    const chave = chaveUnidade(d.bloco, d.numero);
    if (existentes.has(chave)) {
      acusar(linha, 'numero', 'Esta unidade já está cadastrada.');
      continue;
    }
    let unidade = novas.get(chave);
    if (!unidade) {
      let blocoId: string | null = null;
      if (d.bloco) {
        blocoId = blocoIds.get(d.bloco.toLowerCase()) ?? null;
        if (!blocoId) {
          blocoId = uuidv7();
          ordem += 1;
          blocoIds.set(d.bloco.toLowerCase(), blocoId);
          novosBlocos.push({ id: blocoId, condominioId, nome: d.bloco, ordem });
        }
      }
      unidade = {
        id: uuidv7(),
        condominioId,
        blocoId,
        numero: d.numero,
        tipo: d.tipo,
        fracaoIdeal: d.fracao_ideal,
        areaM2: d.area_m2 ?? null,
      };
      novas.set(chave, unidade);
    } else if (
      unidade.tipo !== d.tipo ||
      fracaoEmMilionesimos(unidade.fracaoIdeal) !== fracaoEmMilionesimos(d.fracao_ideal) ||
      unidade.areaM2 !== (d.area_m2 ?? null)
    )
      acusar(linha, 'numero', 'Os dados desta unidade diferem dos de uma linha anterior.');

    if (!d.nome && !d.email && !d.telefone && !d.perfil) continue;
    for (const c of ['nome', 'email', 'perfil'] as const)
      if (!d[c]) acusar(linha, c, 'Preencha nome, e-mail e perfil, ou deixe os três em branco.');
    if (!d.nome || !d.email || !d.perfil) continue;
    const pessoa = JSON.stringify([chave, d.email]);
    if (pessoas.has(pessoa)) acusar(linha, 'email', 'Esta pessoa já aparece nesta unidade.');
    pessoas.add(pessoa);
    novosConvites.push({
      condominioId,
      nome: d.nome,
      email: d.email,
      telefone: d.telefone ?? null,
      papel: 'morador',
      subtipo: d.perfil,
      unidadeId: unidade.id,
      // Nenhum token existe até o síndico enviar o convite (reenviar gera um): nada é enviado aqui.
      tokenHash: gerarToken(32),
      status: 'expirado',
      expiraEm: ctx.agora,
      criadoPor: ctx.usuario.id,
      criadoEm: ctx.agora,
    });
  }

  return async () => {
    await emLotes(novosBlocos, (l) => tx.insert(blocos).values(l));
    await emLotes([...novas.values()], (l) => tx.insert(unidades).values(l));
    await emLotes(novosConvites, (l) => tx.insert(convites).values(l));
    return { blocos: novosBlocos.length, unidades: novas.size, convites: novosConvites.length };
  };
}

/** Conta do plano "Saldos iniciais" da natureza pedida (cria com um código livre se faltar). */
async function contaDeSaldos(ctx: Quem, natureza: 'receita' | 'despesa'): Promise<string> {
  const contas = await ctx.tx.select().from(planoContas);
  const nome = 'Saldos iniciais';
  const existente = contas.find((c) => c.nome === nome && c.natureza === natureza);
  if (existente) return existente.id;
  const grupo = natureza === 'receita' ? '1' : '2';
  const pai = contas.find((c) => c.codigo === grupo && c.natureza === natureza);
  let n = 99;
  while (contas.some((c) => c.codigo === `${grupo}.${n}`)) n += 1;
  const [criada] = await ctx.tx
    .insert(planoContas)
    .values({
      condominioId: ctx.condominio.id,
      codigo: `${grupo}.${n}`,
      nome,
      natureza,
      paiId: pai?.id ?? null,
    })
    .returning({ id: planoContas.id });
  return criada!.id;
}

async function prepararSaldos(
  ctx: Quem,
  linhas: Linha<z.infer<typeof SaldoInicial>>[],
  acusar: Acusar,
): Promise<Gravar> {
  const { tx } = ctx;
  const condominioId = ctx.condominio.id;
  const hoje = diaEmSaoPaulo(ctx.agora);
  const contas = new Map(
    (await tx.select().from(contasFinanceiras)).map((c) => [c.nome.toLowerCase(), c]),
  );
  const usadas = await tx.selectDistinct({ id: lancamentos.contaFinanceiraId }).from(lancamentos);
  const comLancamento = new Set(usadas.map((l) => l.id));
  const fechadas = new Set(
    (
      await tx
        .select({ mes: competencias.mes })
        .from(competencias)
        .where(eq(competencias.status, 'fechada'))
    ).map((c) => c.mes),
  );
  const vistas = new Set<string>();

  for (const { linha, dados: d } of linhas) {
    const nome = d.conta.toLowerCase();
    const conta = contas.get(nome);
    if (vistas.has(nome)) acusar(linha, 'conta', 'Esta conta já aparece em uma linha anterior.');
    vistas.add(nome);
    if (conta && conta.tipo !== d.tipo)
      acusar(linha, 'tipo', 'A conta já está cadastrada com outro tipo.');
    if (conta && !conta.ativa) acusar(linha, 'conta', 'Esta conta está desativada.');
    if (conta && comLancamento.has(conta.id))
      acusar(linha, 'conta', 'Esta conta já tem lançamentos: o saldo inicial não pode entrar.');
    if (d.data > hoje) acusar(linha, 'data', 'A data não pode ser futura.');
    if (fechadas.has(competenciaDoDia(d.data))) acusar(linha, 'data', 'Este mês está fechado.');
  }

  return async () => {
    let criadas = 0;
    let lancados = 0;
    for (const { dados: d } of linhas) {
      let contaId = contas.get(d.conta.toLowerCase())?.id;
      if (!contaId) {
        const [nova] = await tx
          .insert(contasFinanceiras)
          .values({ condominioId, nome: d.conta, tipo: d.tipo })
          .returning({ id: contasFinanceiras.id });
        contaId = nova!.id;
        criadas += 1;
      }
      if (d.saldo === 0) continue;
      const tipo = d.saldo > 0 ? 'receita' : 'despesa';
      await tx.insert(lancamentos).values({
        condominioId,
        contaFinanceiraId: contaId,
        planoContaId: await contaDeSaldos(ctx, tipo),
        tipo,
        valorCentavos: Math.abs(d.saldo),
        data: d.data,
        historico: 'Saldo inicial importado da administradora anterior',
        criadoPor: ctx.usuario.id,
      });
      lancados += 1;
    }
    return { contas: criadas, lancamentos: lancados };
  };
}

async function prepararCobrancas(
  ctx: Quem,
  linhas: Linha<z.infer<typeof CobrancaAberta>>[],
  acusar: Acusar,
  atrasadas: boolean,
): Promise<Gravar> {
  const { tx } = ctx;
  const condominioId = ctx.condominio.id;
  const limite = ultimoVencimentoEmAtraso(diaEmSaoPaulo(ctx.agora));
  const porChave = await unidadesPorChave(tx);
  const chave = (unidadeId: string, competencia: string, vencimento: string, valor: number) =>
    `${unidadeId}|${competencia}|${vencimento}|${valor}`;
  const meses = [...new Set(linhas.map((l) => l.dados.competencia))];
  const atuais = meses.length
    ? await tx
        .select()
        .from(cobrancas)
        .where(and(inArray(cobrancas.competencia, meses), ne(cobrancas.status, 'cancelada')))
    : [];
  const vistas = new Set(
    atuais.map((c) => chave(c.unidadeId, c.competencia, c.vencimento, c.valorCentavos)),
  );
  const informados = linhas.flatMap((l) => l.dados.nosso_numero ?? []);
  const repetidos = informados.length
    ? await tx
        .select({ n: cobrancas.nossoNumero })
        .from(cobrancas)
        .where(inArray(cobrancas.nossoNumero, informados))
    : [];
  const numeros = new Set(repetidos.map((r) => r.n));
  const novas: (typeof cobrancas.$inferInsert & { id: string })[] = [];

  for (const { linha, dados: d } of linhas) {
    const unidadeId = porChave.get(chaveUnidade(d.bloco, d.numero));
    if (!unidadeId) {
      acusar(linha, 'numero', 'Unidade não encontrada. Importe as unidades antes.');
      continue;
    }
    if (atrasadas && d.vencimento > limite)
      acusar(linha, 'vencimento', `Ainda não está em atraso (até ${formatarDia(limite)}).`);
    if (!atrasadas && d.vencimento <= limite)
      acusar(linha, 'vencimento', 'Já está em atraso: use a planilha de inadimplência.');
    const c = chave(unidadeId, d.competencia, d.vencimento, d.valor);
    if (vistas.has(c)) acusar(linha, null, 'Esta cobrança já existe.');
    vistas.add(c);
    if (d.nosso_numero && numeros.has(d.nosso_numero))
      acusar(linha, 'nosso_numero', 'Este nosso número já existe.');
    if (d.nosso_numero) numeros.add(d.nosso_numero);
    novas.push({
      id: uuidv7(),
      condominioId,
      unidadeId,
      competencia: d.competencia,
      vencimento: d.vencimento,
      valorCentavos: d.valor,
      // Com nosso número, o boleto já existe no banco e não pode ser registrado de novo.
      status: atrasadas ? 'vencida' : d.nosso_numero ? 'registrada' : 'emitida',
      nossoNumero: d.nosso_numero ?? null,
      emitidaEm: ctx.agora,
      registradaEm: d.nosso_numero ? ctx.agora : null,
    });
  }

  return async () => {
    await emLotes(novas, (l) => tx.insert(cobrancas).values(l));
    await emLotes(novas, (l) =>
      tx.insert(cobrancaItens).values(
        l.map((c) => ({
          condominioId,
          cobrancaId: c.id,
          tipo: 'outro',
          descricao: 'Cobrança importada da administradora anterior',
          valorCentavos: c.valorCentavos,
        })),
      ),
    );
    return { cobrancas: novas.length };
  };
}

async function prepararFornecedores(
  ctx: Quem,
  linhas: Linha<z.infer<typeof Fornecedor>>[],
  acusar: Acusar,
): Promise<Gravar> {
  const { tx } = ctx;
  const atuais = await tx.select({ documento: fornecedores.documento }).from(fornecedores);
  const vistos = new Set(atuais.map((f) => f.documento));
  for (const { linha, dados } of linhas) {
    if (vistos.has(dados.documento)) acusar(linha, 'documento', 'Este CPF/CNPJ já existe.');
    vistos.add(dados.documento);
  }
  return async () => {
    const novos = linhas.map((l) => ({ ...l.dados, condominioId: ctx.condominio.id }));
    await emLotes(novos, (l) => tx.insert(fornecedores).values(l));
    return { fornecedores: novos.length };
  };
}

async function prepararPlano(
  ctx: Quem,
  linhas: Linha<z.infer<typeof PlanoConta>>[],
  acusar: Acusar,
): Promise<Gravar> {
  const { tx } = ctx;
  const contas = new Map<string, { id: string; natureza: string }>(
    (await tx.select().from(planoContas)).map((c) => [c.codigo, c]),
  );
  const novas: (Linha<z.infer<typeof PlanoConta>> & { id: string })[] = [];
  for (const l of linhas) {
    if (contas.has(l.dados.codigo)) {
      acusar(l.linha, 'codigo', 'Este código já existe no plano de contas.');
      continue;
    }
    const id = uuidv7();
    contas.set(l.dados.codigo, { id, natureza: l.dados.natureza });
    novas.push({ ...l, id });
  }
  const paiDe = (codigo: string) => codigo.slice(0, Math.max(0, codigo.lastIndexOf('.')));
  for (const { linha, dados } of novas) {
    const codigoPai = paiDe(dados.codigo);
    if (!codigoPai) continue;
    const pai = contas.get(codigoPai);
    if (!pai) acusar(linha, 'codigo', `Falta a conta superior ${codigoPai}.`);
    else if (pai.natureza !== dados.natureza)
      acusar(linha, 'natureza', `A conta superior ${codigoPai} tem outra natureza.`);
  }
  return async () => {
    // As contas superiores entram antes (a FK é conferida no fim de cada comando).
    const nivel = (codigo: string) => codigo.split('.').length;
    const ordenadas = [...novas].sort((a, b) => nivel(a.dados.codigo) - nivel(b.dados.codigo));
    await emLotes(ordenadas, (l) =>
      tx.insert(planoContas).values(
        l.map(({ id, dados }) => ({
          ...dados,
          id,
          condominioId: ctx.condominio.id,
          paiId: contas.get(paiDe(dados.codigo))?.id ?? null,
        })),
      ),
    );
    return { contas: ordenadas.length };
  };
}

/* ----------------------------------------------------------------- análise */

function definir<T extends z.ZodObject>(
  esquema: T,
  preparar: (ctx: Quem, linhas: Linha<z.output<T>>[], acusar: Acusar) => Promise<Gravar>,
) {
  const colunas = Object.keys(esquema.shape);
  return {
    colunas,
    obrigatorias: colunas.filter(
      (c) => !(esquema.shape[c] as z.ZodType).safeParse(undefined).success,
    ),
    async analisar(
      ctx: Quem,
      registros: { linha: number; dados: Record<string, string> }[],
      acusar: Acusar,
    ): Promise<Gravar> {
      const validas: Linha<z.output<T>>[] = [];
      for (const { linha, dados } of registros) {
        const r = esquema.safeParse(dados);
        if (r.success) validas.push({ linha, dados: r.data });
        else for (const i of r.error.issues) acusar(linha, String(i.path[0] ?? ''), i.message);
      }
      return preparar(ctx, validas, acusar);
    },
  };
}

const IMPORTACOES = {
  unidades_moradores: definir(UnidadeMorador, prepararUnidades),
  saldos_iniciais: definir(SaldoInicial, prepararSaldos),
  inadimplencia: definir(CobrancaAtrasada, (ctx, linhas, acusar) =>
    prepararCobrancas(ctx, linhas, acusar, true),
  ),
  cobrancas_abertas: definir(CobrancaAberta, (ctx, linhas, acusar) =>
    prepararCobrancas(ctx, linhas, acusar, false),
  ),
  fornecedores: definir(Fornecedor, prepararFornecedores),
  plano_contas: definir(PlanoConta, prepararPlano),
} satisfies Record<TipoImportacao, unknown>;

/** CSV modelo: só o cabeçalho, com BOM e ";" para abrir direto no Excel em português. */
export const modeloCsv = (tipo: TipoImportacao) =>
  Buffer.concat([
    Buffer.from([0xef, 0xbb, 0xbf]),
    Buffer.from(`${IMPORTACOES[tipo].colunas.join(';')}
`),
  ]);

export interface Analise {
  totalLinhas: number;
  linhasValidas: number;
  erros: ErroLinha[];
  amostra: Record<string, string>[];
  gravar: Gravar;
}

export async function analisarImportacao(
  ctx: Quem,
  tipo: TipoImportacao,
  planilha: LinhaPlanilha[],
): Promise<Analise> {
  const definicao = IMPORTACOES[tipo];
  const [cabecalho, ...corpo] = planilha;
  if (!cabecalho || !corpo.length)
    throw falha('arquivo_invalido', 'A planilha precisa do cabeçalho e de pelo menos uma linha.');
  const titulos = cabecalho.celulas.map(normalizar);
  const faltam = definicao.obrigatorias.filter((c) => !titulos.includes(c));
  if (faltam.length)
    throw falha(
      'arquivo_invalido',
      `Faltam colunas no cabeçalho: ${faltam.join(', ')}. Baixe o modelo e confira.`,
    );
  const posicoes = definicao.colunas
    .map((coluna) => [coluna, titulos.indexOf(coluna)] as const)
    .filter(([, i]) => i >= 0);
  const registros = corpo.map(({ numero, celulas }) => ({
    linha: numero,
    // Célula vazia = campo ausente.
    dados: Object.fromEntries(
      posicoes.flatMap(([coluna, i]) => (celulas[i] ? [[coluna, celulas[i]]] : [])),
    ) as Record<string, string>,
  }));
  const erros: ErroLinha[] = [];
  const gravar = await definicao.analisar(ctx, registros, (linha, coluna, mensagem) => {
    erros.push({ linha, campo: coluna || null, mensagem });
  });
  erros.sort((a, b) => a.linha - b.linha);
  return {
    totalLinhas: registros.length,
    linhasValidas: registros.length - new Set(erros.map((e) => e.linha)).size,
    erros,
    amostra: registros.slice(0, 20).map((r) => r.dados),
    gravar,
  };
}
