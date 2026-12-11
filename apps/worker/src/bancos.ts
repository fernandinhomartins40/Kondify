/**
 * Jobs dos bancos (PRD §7.4, §8.4). Toda chamada ao banco fica entre duas transações curtas, nunca
 * dentro de uma. O payload tem só um id: credencial, CPF e resposta do banco ficam na memória.
 *
 * Nunca dois boletos da mesma cobrança: antes de chamar o banco, a cobrança é marcada com o
 * `provedor`. Se a resposta se perder (prazo, queda do worker), a marca fica, e a próxima tentativa
 * só registra de novo depois que o banco responder que o boleto não existe. Se o banco não permite
 * essa consulta, uma pessoa precisa conferir.
 */
import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import {
  ErroBancario,
  criarProvedorEfi,
  transporteUndici,
  type Credenciais,
  type Pagador,
  type ProvedorBancario,
  type ReferenciaCobranca,
  type Transporte,
} from '@kondify/bancos';
import { comCondominio, comPlataforma, schema, type BancoDados } from '@kondify/db';
import { criarBanco, lerCredenciais } from '@kondify/financeiro/bancosConexao';
import {
  aplicarInforme,
  criarPendencia,
  gravarEventos,
  guardarIdExterno,
  localizar,
  processarEvento,
  referenciaDe,
  travarEvento,
  type Informe,
} from '@kondify/financeiro/bancosEventos';
import { decifrar, type ChavesMestras } from '@kondify/financeiro/cripto';
import {
  bloqueadas,
  conexaoAtiva,
  ehCnab,
  encerrarBoleto,
  enfileirarBanco,
  registrarPendentes,
  seuNumeroDe,
  type Ambiente,
  type Conexao,
} from '@kondify/financeiro/financeiroBanco';
import { lerConfiguracoes } from '@kondify/financeiro/financeiroBase';
import {
  encargosDoBoleto,
  travarCobranca,
  type Cobranca,
} from '@kondify/financeiro/financeiroCobrancas';
import { rotuloUnidade } from '@kondify/financeiro/unidades';
import { diaEmSaoPaulo } from '@kondify/shared';
import { Endereco } from '@kondify/shared/api';
import { avisarCobrancas } from './avisosCobranca.js';
import { gerarRemessa } from './bancosRemessa.js';
import { ErroJob, type ContextoJob, type HandlersFila, type JobFila } from './fila.js';
import type { Log } from './log.js';

const { blocos, cobrancas, condominios, conexoesBancarias, eventosBancarios, unidades, usuarios } =
  schema;

export interface ConfigBancos {
  chaves: ChavesMestras;
  ambiente: Ambiente;
  arquivosDir: string;
  /**
   * APP_URL pública (https): vira a URL de aviso que a Efí recebe em cada cobrança. Sem ela
   * (ou em http/localhost, que a Efí recusa), os pagamentos da Efí entram só pela consulta.
   */
  appUrl?: string;
  /** Só os testes trocam (fixtures, sem rede). */
  transporte?: Transporte;
}

export interface DepsBancos extends ConfigBancos {
  db: BancoDados;
}

/** Só https e fora da máquina local: é o endereço que um banco de fora vai chamar. */
export function urlPublica(url: string | undefined): string | undefined {
  try {
    const u = new URL(url ?? '');
    if (u.protocol !== 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))
      return undefined;
    return url!.replace(/\/+$/, '');
  } catch {
    return undefined;
  }
}

/** Sem uma chave mestra válida, os jobs dos bancos ficam pendentes e o worker sobe normalmente. */
export function lerConfigBancos(env: NodeJS.ProcessEnv, log: Log): ConfigBancos | undefined {
  const ambiente: Ambiente =
    env.NODE_ENV === 'production' ? 'production' : env.NODE_ENV === 'test' ? 'test' : 'development';
  const valida = (chave: string) => /^[0-9a-f]{64}$/i.test(chave);
  const chaveMestra = env.CHAVE_MESTRA || (ambiente === 'production' ? '' : '0'.repeat(64));
  const anterior = env.CHAVE_MESTRA_ANTERIOR;
  if (!valida(chaveMestra) || (anterior && !valida(anterior)) || !env.ARQUIVOS_DIR) {
    if (ambiente === 'production' || env.CHAVE_MESTRA)
      log.error({}, 'bancos desligados: confira CHAVE_MESTRA e ARQUIVOS_DIR');
    return undefined;
  }
  return {
    ambiente,
    arquivosDir: env.ARQUIVOS_DIR,
    ...(urlPublica(env.APP_URL) ? { appUrl: urlPublica(env.APP_URL) } : {}),
    chaves: {
      chaveMestra,
      chaveMestraVersao: Number(env.CHAVE_MESTRA_VERSAO || 1),
      chaveMestraAnterior: anterior
        ? { chave: anterior, versao: Number(env.CHAVE_MESTRA_ANTERIOR_VERSAO || 0) }
        : null,
    },
  };
}

/* ------------------------------------------------------------------ pagador */

export type PagadorOuErro = { pagador: Pagador } | { erro: string };

/** CPF do responsável financeiro. Precisa de `comPlataforma`: o papel da aplicação não lê o CPF. */
export async function lerPagadores(
  d: DepsBancos,
  condominioId: string,
  ids: string[],
): Promise<Map<string, PagadorOuErro>> {
  if (!ids.length) return new Map();
  const linhas = await comPlataforma(d.db, (tx) =>
    tx
      .select({
        id: cobrancas.id,
        numero: unidades.numero,
        bloco: blocos.nome,
        endereco: condominios.endereco,
        usuarioId: usuarios.id,
        nome: usuarios.nome,
        cpf: usuarios.cpfCifrado,
      })
      .from(cobrancas)
      .innerJoin(condominios, eq(condominios.id, cobrancas.condominioId))
      .innerJoin(
        unidades,
        and(eq(unidades.id, cobrancas.unidadeId), eq(unidades.condominioId, condominioId)),
      )
      .leftJoin(blocos, eq(blocos.id, unidades.blocoId))
      .leftJoin(usuarios, eq(usuarios.id, unidades.responsavelFinanceiroId))
      .where(and(eq(cobrancas.condominioId, condominioId), inArray(cobrancas.id, ids))),
  );
  return new Map(
    linhas.map((l): [string, PagadorOuErro] => {
      const documento = l.usuarioId && l.cpf && decifrar(d.chaves, l.cpf, `cpf:${l.usuarioId}`);
      if (!documento || !l.nome)
        return [
          l.id,
          {
            erro: 'Sem boleto: a unidade precisa de um responsável financeiro com CPF cadastrado.',
          },
        ];
      const e = Endereco.safeParse(l.endereco);
      if (!e.success)
        return [l.id, { erro: 'Sem boleto: confira o endereço do condomínio nas configurações.' }];
      const { logradouro, numero, bairro, cidade, uf, cep } = e.data;
      const complemento = rotuloUnidade(l.bloco, l.numero);
      // O e-mail não vai ao banco: ele não é necessário para o boleto.
      return [
        l.id,
        {
          pagador: {
            nome: l.nome,
            documento,
            endereco: { logradouro, numero, complemento, bairro, cidade, uf, cep },
          },
        },
      ];
    }),
  );
}

/**
 * O boleto não leva desconto: com ele na cobrança (gravado na emissão ou, nas antigas, o da
 * configuração), quem pagasse em dia pagaria a mais.
 */
export function motivoSemBoleto(
  p: PagadorOuErro | undefined,
  cfg: { descontoPontualidadePontosBase: number },
  c: Pick<Cobranca, 'origemAcordoId' | 'descontoPontualidadePontosBase'>,
): string | null {
  if (!p) return 'Sem boleto: a unidade desta cobrança não foi encontrada.';
  if ('erro' in p) return p.erro;
  return (c.descontoPontualidadePontosBase ?? cfg.descontoPontualidadePontosBase) &&
    !c.origemAcordoId
    ? 'Sem boleto: o desconto de pontualidade ainda não pode ir no boleto deste banco, e o valor sairia errado.'
    : null;
}

/* ------------------------------------------------------------------ chamadas */

const idDe = (job: JobFila): string => {
  if (typeof job.payload.id !== 'string')
    throw new ErroJob('job do banco sem id', { definitivo: true });
  return job.payload.id;
};
const condominioDe = (job: JobFila): string => {
  if (!job.condominioId) throw new ErroJob('job do banco sem condomínio', { definitivo: true });
  return job.condominioId;
};
const ultima = (job: JobFila) => job.tentativas >= job.maxTentativas;

/** Abre a credencial e anota se a chamada passou da autenticação (só daí pode ter criado algo). */
function conectar(d: DepsBancos, conexao: Conexao) {
  const rastro = { operou: false };
  const transporte = d.transporte ?? transporteUndici;
  const banco: ProvedorBancario = criarBanco(conexao.provedor, d.ambiente, (req) => {
    if (!/\/(token|authorize)$/.test(new URL(req.url).pathname)) rastro.operou = true;
    return transporte(req);
  });
  const credenciais: Credenciais = lerCredenciais(d.chaves, conexao);
  return { banco, credenciais, rastro };
}

/** O banco com certeza não criou nada. Em qualquer dúvida (prazo, rede, 5xx, 409), devolve falso. */
function semEfeito(e: unknown, operou: boolean): boolean {
  if (!operou) return true;
  if (!(e instanceof ErroBancario) || e.status === undefined) return false;
  return e.status >= 400 && e.status < 500 && ![408, 409, 425].includes(e.status);
}

const valeRepetir = (e: ErroBancario) =>
  ['timeout', 'rede', 'resposta_invalida'].includes(e.codigo) ||
  e.status === 429 ||
  (e.status ?? 0) >= 500;

/** As mensagens de `ErroBancario` são neutras; as de outros erros podem ter dados. */
const mensagemDe = (e: unknown) =>
  e instanceof ErroBancario ? e.message : 'Falha inesperada ao falar com o banco.';

async function buscarConexao(d: DepsBancos, condominioId: string, id: string) {
  const [c] = await comCondominio(d.db, { condominioId, usuarioId: null }, (tx) =>
    tx
      .select()
      .from(conexoesBancarias)
      .where(and(eq(conexoesBancarias.id, id), ne(conexoesBancarias.status, 'desativada'))),
  );
  return c ?? null;
}

/**
 * Como achar no banco um boleto cujo registro ficou sem resposta. Só o PJBank consulta pelo número
 * que NÓS escolhemos. Sicredi, Cora e Efí exigem um id que só viria na resposta perdida.
 */
function referenciaSemResposta(provedor: string, cobrancaId: string): ReferenciaCobranca | null {
  return provedor === 'pjbank' ? { nossoNumero: '', seuNumero: seuNumeroDe(cobrancaId) } : null;
}

/* ------------------------------------------------------------------ registro */

async function registrar(d: DepsBancos, job: JobFila, ctx: ContextoJob): Promise<void> {
  const id = idDe(job);
  const condominioId = condominioDe(job);
  const { agora } = ctx;
  const noCondominio = { condominioId, usuarioId: null };
  const pagador = (await lerPagadores(d, condominioId, [id])).get(id);
  if (!pagador) return;

  const inicio = await comCondominio(d.db, noCondominio, async (tx) => {
    const [antes] = await tx
      .select({ conexaoId: cobrancas.conexaoId })
      .from(cobrancas)
      .where(eq(cobrancas.id, id));
    const conexaoId = antes?.conexaoId ?? (await conexaoAtiva(tx, condominioId))?.id;
    if (!conexaoId) return null;
    // Trava a conexão antes da cobrança: a conta não pode ser trocada com um registro em andamento.
    const [conexao] = await tx
      .select()
      .from(conexoesBancarias)
      .where(and(eq(conexoesBancarias.id, conexaoId), ne(conexoesBancarias.status, 'desativada')))
      .for('share');
    const c = await travarCobranca(tx, id);
    if (!conexao || c.nossoNumero || ehCnab(conexao.provedor) || conexao.provedor === 'simulado')
      return null;
    const podeRegistrar = c.status === 'emitida' && c.vencimento >= diaEmSaoPaulo(agora);
    const { cobranca: cfg } = await lerConfiguracoes(tx, condominioId);
    const encargos = (await encargosDoBoleto(tx, [c], cfg)).get(c.id)!;
    const recusa = !podeRegistrar
      ? 'Sem boleto: emita a segunda via para gerar um.'
      : motivoSemBoleto(pagador, cfg, c);
    if (c.provedor)
      return c.conexaoId === conexao.id ? { c, conexao, encargos, retomada: true, recusa } : null;

    if (c.conexaoId || !podeRegistrar || conexao.status !== 'ativa') return null;
    if ((await bloqueadas(tx, [id])).length) return null;
    if (recusa) {
      await tx.update(cobrancas).set({ erroRegistro: recusa }).where(eq(cobrancas.id, id));
      return null;
    }
    await tx
      .update(cobrancas)
      .set({
        provedor: conexao.provedor,
        conexaoId: conexao.id,
        erroRegistro: 'Sem boleto por enquanto: aguardando a confirmação do banco.',
      })
      .where(eq(cobrancas.id, id));
    return { c, conexao, encargos, retomada: false, recusa };
  });
  if (!inicio) return;
  const { c, conexao, encargos } = inicio;

  /** Muda a cobrança só se ela ainda é a mesma tentativa, sem número. */
  const atualizar = (dados: Partial<typeof cobrancas.$inferInsert>) =>
    comCondominio(d.db, noCondominio, (tx) =>
      tx
        .update(cobrancas)
        .set(dados)
        .where(
          and(
            eq(cobrancas.id, id),
            eq(cobrancas.conexaoId, conexao.id),
            eq(cobrancas.provedor, conexao.provedor),
            isNull(cobrancas.nossoNumero),
          ),
        ),
    );
  const desfazer = (erroRegistro: string) =>
    atualizar({ provedor: null, conexaoId: null, erroRegistro });
  /** Uma pessoa precisa conferir no banco: o Kondify não registra de novo. */
  const pedirConferencia = async (motivo: string) => {
    await comCondominio(d.db, noCondominio, async (tx) => {
      await criarPendencia(
        tx,
        { condominioId, cobrancaId: id, eventoId: null, descricao: motivo },
        agora,
      );
      await tx.update(cobrancas).set({ erroRegistro: motivo }).where(eq(cobrancas.id, id));
    });
    throw new ErroJob('registro sem confirmação: precisa de conferência', { definitivo: true });
  };

  let acesso;
  try {
    acesso = conectar(d, conexao);
  } catch (e) {
    if (!inicio.retomada) await desfazer(mensagemDe(e));
    throw new ErroJob(mensagemDe(e), { definitivo: true });
  }
  const { banco, credenciais, rastro } = acesso;

  if (inicio.retomada) {
    const ref = referenciaSemResposta(conexao.provedor, id);
    if (!ref)
      return pedirConferencia(
        `O banco não confirmou se criou o boleto (seu número ${seuNumeroDe(id)}). Confira no banco. Para não duplicar, o Kondify não registra de novo.`,
      );
    let existe = true;
    try {
      await banco.consultarCobranca(credenciais, ref);
    } catch (e) {
      if (!(e instanceof ErroBancario) || e.codigo !== 'nao_encontrado') {
        if (ultima(job))
          return pedirConferencia(
            `Não foi possível saber se o banco criou o boleto (seu número ${seuNumeroDe(id)}). Confira no banco.`,
          );
        throw new ErroJob(mensagemDe(e));
      }
      existe = false;
    }
    if (existe)
      return pedirConferencia(
        `O banco já tem o boleto desta cobrança (seu número ${seuNumeroDe(id)}), mas a resposta com os dados dele se perdeu. Confira no banco.`,
      );
    if (inicio.recusa) {
      await desfazer(inicio.recusa);
      return;
    }
  }
  if ('erro' in pagador) return;

  // Confere o lease na última hora: um worker que ficou parado não pode emitir junto com outro.
  await ctx.gravarPayload(job.payload);
  rastro.operou = false;
  let r;
  try {
    r = await banco.registrarCobranca(credenciais, {
      id,
      seuNumero: seuNumeroDe(id),
      valorCentavos: c.valorCentavos,
      vencimento: c.vencimento,
      emissao: diaEmSaoPaulo(agora),
      pagador: pagador.pagador,
      descricao: 'Taxa condominial',
      ...encargos,
      ...(d.appUrl
        ? { urlAviso: `${d.appUrl}/api/webhooks/bancos/${conexao.provedor}/${conexao.id}` }
        : {}),
    });
    if (!r.nossoNumero)
      throw new ErroBancario('resposta_invalida', 'O banco não informou o boleto.');
  } catch (e) {
    if (!semEfeito(e, rastro.operou))
      // A marca continua: a próxima tentativa consulta antes.
      throw new ErroJob(`registro sem confirmação: ${mensagemDe(e)}`);
    await desfazer(`Sem boleto: ${mensagemDe(e)}`);
    if (e instanceof ErroBancario && e.codigo === 'credenciais_invalidas')
      await marcarErro(d, conexao, e.message, agora);
    throw new ErroJob(mensagemDe(e), {
      definitivo: !(e instanceof ErroBancario) || !valeRepetir(e),
    });
  }
  const { nossoNumero, idExterno, urlPdf } = r;
  const gravadas = await comCondominio(d.db, noCondominio, async (tx) => {
    const atual = await travarCobranca(tx, id);
    if (atual.conexaoId !== conexao.id || atual.nossoNumero) return 0;
    await tx
      .update(cobrancas)
      .set({
        nossoNumero,
        linhaDigitavel: r.linhaDigitavel ?? null,
        codigoBarras: r.codigoBarras ?? null,
        pixCopiaCola: r.pixCopiaECola ?? null,
        // O morador abre este link: só HTTPS.
        urlPdf: urlPdf?.startsWith('https://') ? urlPdf : null,
        registradaEm: agora,
        erroRegistro: null,
        status: atual.status === 'emitida' ? 'registrada' : atual.status,
      })
      .where(eq(cobrancas.id, id));
    if (idExterno && idExterno !== nossoNumero)
      await guardarIdExterno(tx, conexao, atual, idExterno, agora);
    return 1;
  });
  if (!gravadas)
    throw new ErroJob('a cobrança mudou durante o registro: confira no banco', {
      definitivo: true,
    });
}

async function marcarErro(d: DepsBancos, conexao: Conexao, erro: string, agora: Date) {
  await comCondominio(d.db, { condominioId: conexao.condominioId, usuarioId: null }, (tx) =>
    tx
      .update(conexoesBancarias)
      .set({ status: 'erro', ultimoErro: erro, atualizadoEm: agora })
      // Se a credencial foi trocada nesse meio tempo, o erro é da antiga.
      .where(mesmaCredencial(conexao)),
  );
}

const mesmaCredencial = (conexao: Conexao) =>
  and(
    eq(conexoesBancarias.id, conexao.id),
    eq(conexoesBancarias.credenciaisCifradas, conexao.credenciaisCifradas),
    sql`${conexoesBancarias.certificadoCifrado} is not distinct from ${conexao.certificadoCifrado}`,
  );

/* ------------------------------------------------------- consulta e evento */

/** Cobrança com boleto ativo e o que é preciso para falar com o banco sobre ele. */
async function abrirBoleto(d: DepsBancos, condominioId: string, id: string) {
  const r = await comCondominio(d.db, { condominioId, usuarioId: null }, async (tx) => {
    const [c] = await tx.select().from(cobrancas).where(eq(cobrancas.id, id));
    return c?.provedor && c.nossoNumero && c.conexaoId
      ? { c, ref: await referenciaDe(tx, c) }
      : null;
  });
  if (!r) return null;
  const conexao = await buscarConexao(d, condominioId, r.c.conexaoId!);
  if (!conexao || ehCnab(conexao.provedor)) return null;
  return { ...r, conexao, ...conectar(d, conexao) };
}

type Boleto = NonNullable<Awaited<ReturnType<typeof abrirBoleto>>>;

async function consultar(b: Boleto): Promise<Informe> {
  const s = await b.banco.consultarCobranca(b.credenciais, b.ref);
  return {
    situacao: s.situacao,
    valorPagoCentavos: s.valorPagoCentavos,
    data: s.dataPagamento,
  };
}

const aplicar = (d: DepsBancos, b: Boleto, informe: Informe, agora: Date) =>
  comCondominio(d.db, { condominioId: b.c.condominioId, usuarioId: null }, async (tx) => {
    const r = await aplicarInforme(
      tx,
      b.conexao,
      { cobranca: { id: b.c.id, certa: true }, numero: b.ref.nossoNumero },
      informe,
      null,
      agora,
      d.ambiente,
    );
    if (r === 'baixada') await avisarCobrancas(tx, b.c.condominioId, [b.c.id], 'paga', agora);
    return r;
  });

async function consultarBoleto(d: DepsBancos, job: JobFila, { agora }: ContextoJob) {
  const b = await abrirBoleto(d, condominioDe(job), idDe(job));
  if (!b) return;
  await aplicar(d, b, await consultar(b), agora);
}

async function processar(d: DepsBancos, job: JobFila, { agora }: ContextoJob): Promise<void> {
  const id = idDe(job);
  const condominioId = condominioDe(job);
  const noCondominio = { condominioId, usuarioId: null };
  const e = await comCondominio(d.db, noCondominio, (tx) => travarEvento(tx, id));
  if (!e) return;
  const conexao = await buscarConexao(d, condominioId, e.evento.conexaoId);
  if (!conexao)
    throw new ErroJob('evento de uma conexão que não existe mais', { definitivo: true });
  const { resumo } = e;

  // A Efí avisa só com um código: os eventos vêm de uma consulta autenticada.
  if (conexao.provedor === 'efi' && resumo.exigeConfirmacao && resumo.codigo) {
    const efi = criarProvedorEfi(d.transporte ? { transporte: d.transporte } : {});
    const lidos = await efi.buscarNotificacao(lerCredenciais(d.chaves, conexao), resumo.codigo);
    await comCondominio(d.db, noCondominio, async (tx) => {
      const novos = (await gravarEventos(tx, conexao, lidos, agora)).map((n) => n.id);
      await enfileirarBanco(tx, condominioId, 'banco.evento', novos, agora);
      await tx
        .update(eventosBancarios)
        .set({ processadoEm: agora })
        .where(eq(eventosBancarios.id, id));
    });
    return;
  }

  let confirmado: { cobrancaId: string; informe: Informe } | undefined;
  if (resumo.exigeConfirmacao) {
    const achada = await comCondominio(d.db, noCondominio, (tx) =>
      localizar(tx, conexao, resumo.ref),
    );
    const b = achada?.certa ? await abrirBoleto(d, condominioId, achada.id) : null;
    if (b) confirmado = { cobrancaId: b.c.id, informe: await consultar(b) };
  }
  await comCondominio(d.db, noCondominio, async (tx) => {
    if ((await processarEvento(tx, conexao, id, agora, d.ambiente, confirmado)) !== 'baixada')
      return;
    const [ev] = await tx
      .select({ cobrancaId: eventosBancarios.cobrancaId })
      .from(eventosBancarios)
      .where(eq(eventosBancarios.id, id));
    if (ev?.cobrancaId) await avisarCobrancas(tx, condominioId, [ev.cobrancaId], 'paga', agora);
  });
}

/* -------------------------------------------------------------- cancelamento */

async function cancelar(d: DepsBancos, job: JobFila, ctx: ContextoJob): Promise<void> {
  const id = idDe(job);
  const condominioId = condominioDe(job);
  const { agora } = ctx;
  const noCondominio = { condominioId, usuarioId: null };
  const [marca] = await comCondominio(d.db, noCondominio, (tx) =>
    tx
      .select({ id: eventosBancarios.id })
      .from(eventosBancarios)
      .where(
        and(
          eq(eventosBancarios.cobrancaId, id),
          isNull(eventosBancarios.processadoEm),
          sql`${eventosBancarios.idEvento} like 'cancelar:%'`,
        ),
      )
      .limit(1),
  );
  if (!marca) return;
  const b = await abrirBoleto(d, condominioId, id);

  const encerrado = async (informe: Informe) => {
    if (informe.situacao !== 'cancelada' && informe.situacao !== 'rejeitada') return false;
    await comCondominio(d.db, noCondominio, async (tx) => {
      const c: Cobranca = await travarCobranca(tx, id);
      if (c.provedor && c.nossoNumero)
        await encerrarBoleto(tx, c, 'Boleto cancelado no banco.', agora, d.ambiente);
    });
    return true;
  };
  let erro = 'o banco ainda não confirmou o cancelamento';
  if (!b) erro = 'sem conexão para cancelar o boleto';
  else
    try {
      const antes = await consultar(b);
      if (await encerrado(antes)) return;
      if (antes.situacao === 'paga') {
        // Vira pendência: a cobrança já não está em aberto. As novas continuam sem boleto.
        await aplicar(d, b, antes, agora);
        throw new ErroJob('o boleto já foi pago e não pode ser cancelado', { definitivo: true });
      }
      await ctx.gravarPayload(job.payload);
      const r = await b.banco.cancelarCobranca(b.credenciais, b.ref);
      if (!r.ok) erro = r.erro;
      // Só a consulta confirma: alguns bancos aceitam o pedido e cancelam depois.
      else if (await encerrado(await consultar(b))) return;
    } catch (e) {
      if (!(e instanceof ErroBancario)) throw e;
      erro = e.message;
    }
  if (ultima(job) || !b)
    await comCondominio(d.db, noCondominio, (tx) =>
      criarPendencia(
        tx,
        {
          condominioId,
          cobrancaId: id,
          eventoId: marca.id,
          descricao:
            'O banco não confirmou o cancelamento do boleto desta cobrança, e ele ainda pode ser pago. Confira no banco.',
        },
        agora,
      ),
    );
  throw new ErroJob(erro, { definitivo: !b });
}

/* -------------------------------------------------------------------- teste */

async function testar(d: DepsBancos, job: JobFila, { agora }: ContextoJob): Promise<void> {
  const condominioId = condominioDe(job);
  const conexao = await buscarConexao(d, condominioId, idDe(job));
  if (!conexao) return;
  let erro: string | null = null;
  try {
    const { banco, credenciais } = conectar(d, conexao);
    const r = await banco.testarConexao(credenciais);
    if (!r.ok) erro = r.erro;
  } catch (e) {
    erro = mensagemDe(e);
  }
  await comCondominio(d.db, { condominioId, usuarioId: null }, async (tx) => {
    const mudou = await tx
      .update(conexoesBancarias)
      .set({
        status: erro ? 'erro' : 'ativa',
        ultimoTeste: agora,
        ultimoErro: erro,
        atualizadoEm: agora,
      })
      // O resultado vale só para a credencial testada.
      .where(and(mesmaCredencial(conexao), ne(conexoesBancarias.status, 'desativada')))
      .returning({ id: conexoesBancarias.id });
    if (mudou.length && !erro) await registrarPendentes(tx, condominioId, agora, d.ambiente);
  });
}

export function criarHandlersBancos(d: DepsBancos): HandlersFila {
  const comErroNeutro =
    (fn: (d: DepsBancos, job: JobFila, ctx: ContextoJob) => Promise<void>) =>
    async (job: JobFila, ctx: ContextoJob) => {
      try {
        await fn(d, job, ctx);
      } catch (e) {
        if (!(e instanceof ErroBancario)) throw e;
        throw new ErroJob(e.message, { definitivo: !valeRepetir(e) });
      }
    };
  return {
    'banco.registrar': comErroNeutro(registrar),
    'banco.consultar': comErroNeutro(consultarBoleto),
    'banco.evento': comErroNeutro(processar),
    'banco.cancelar': comErroNeutro(cancelar),
    'banco.testar': comErroNeutro(testar),
    'banco.remessa': comErroNeutro((deps, job, ctx) =>
      gerarRemessa(deps, condominioDe(job), idDe(job), ctx.agora),
    ),
  };
}
