/**
 * Remessa CNAB (PRD §8.3): junta os boletos novos e os pedidos de baixa pendentes da conexão. É
 * local, sem rede. O que entra depende só da situação no banco, então repetir o job não gera de
 * novo. A trava das conexões dá um número de arquivo e um nosso número diferentes a cada remessa.
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { ErroBancario, type BancoCnab, type ItemRemessa } from '@kondify/bancos';
import { comCondominio, schema, type Transacao } from '@kondify/db';
import { auditar } from '@kondify/financeiro/auditoria';
import { criarBanco, lerCampos } from '@kondify/financeiro/bancosConexao';
import { criarPendencia } from '@kondify/financeiro/bancosEventos';
import {
  bloqueadas,
  conexaoAtiva,
  pendentesDeRegistro,
  seuNumeroDe,
  type Conexao,
} from '@kondify/financeiro/financeiroBanco';
import { lerConfiguracoes } from '@kondify/financeiro/financeiroBase';
import { encargosDoBoleto, type Cobranca } from '@kondify/financeiro/financeiroCobrancas';
import { diaEmSaoPaulo, somenteDigitos } from '@kondify/shared';
import { lerPagadores, motivoSemBoleto, type DepsBancos } from './bancos.js';
import { ErroJob } from './fila.js';

const { arquivos, cobrancas, condominios, conexoesBancarias, eventosBancarios, remessasCnab } =
  schema;

/** Pedidos de cancelamento desta conexão que ainda não foram em nenhuma remessa. */
const baixasPendentes = (tx: Transacao, conexaoId: string) =>
  tx
    .select({ marca: eventosBancarios, cobranca: cobrancas })
    .from(eventosBancarios)
    .innerJoin(cobrancas, eq(cobrancas.id, eventosBancarios.cobrancaId))
    .where(
      and(
        eq(eventosBancarios.conexaoId, conexaoId),
        isNull(eventosBancarios.processadoEm),
        sql`${eventosBancarios.idEvento} like 'cancelar:%'`,
        sql`not (${eventosBancarios.payloadResumido} ? 'remessaId')`,
      ),
    )
    .orderBy(asc(eventosBancarios.id))
    .limit(1000);

/** Boletos novos (só na conexão em uso) e baixas. */
async function selecionar(tx: Transacao, conexao: Conexao, agora: Date) {
  const { condominioId } = conexao;
  const emUso = (await conexaoAtiva(tx, condominioId))?.id === conexao.id;
  const emitidas = emUso ? await pendentesDeRegistro(tx, condominioId, agora) : [];
  const presas = new Set(
    await bloqueadas(
      tx,
      emitidas.map((c) => c.id),
    ),
  );
  return {
    novas: emitidas.filter((c) => !presas.has(c.id)),
    baixas: await baixasPendentes(tx, conexao.id),
  };
}

/** Continua depois do maior número já usado neste tipo de CNAB, inclusive em boletos encerrados. */
async function proximoNossoNumero(
  tx: Transacao,
  conexao: Conexao,
  inicial: number,
): Promise<bigint> {
  const [r] = await tx
    .select({ maior: sql<string | null>`max(${cobrancas.nossoNumero}::numeric)::text` })
    .from(cobrancas)
    .innerJoin(conexoesBancarias, eq(conexoesBancarias.id, cobrancas.conexaoId))
    .where(
      and(
        eq(conexoesBancarias.condominioId, conexao.condominioId),
        eq(conexoesBancarias.provedor, conexao.provedor),
        sql`${cobrancas.nossoNumero} ~ '^[0-9]{1,20}$'`,
      ),
    );
  const seguinte = BigInt(r?.maior ?? 0) + 1n;
  return seguinte > BigInt(inicial) ? seguinte : BigInt(inicial);
}

/** O número do arquivo fica no nome (`…_000042.REM`). */
async function proximaRemessa(tx: Transacao, conexaoId: string, inicial: number): Promise<number> {
  const [r] = await tx
    .select({
      maior: sql<number>`coalesce(max(substring(${remessasCnab.nomeArquivo} from '_([0-9]+)[.]REM$')::int), 0)::int`,
    })
    .from(remessasCnab)
    .where(eq(remessasCnab.conexaoId, conexaoId));
  return Math.max(r!.maior + 1, inicial);
}

export async function gerarRemessa(
  d: DepsBancos,
  condominioId: string,
  conexaoId: string,
  agora: Date,
): Promise<void> {
  const noCondominio = { condominioId, usuarioId: null };
  const buscar = and(
    eq(conexoesBancarias.id, conexaoId),
    inArray(conexoesBancarias.provedor, ['cnab240', 'cnab400']),
    ne(conexoesBancarias.status, 'desativada'),
  );
  const previa = await comCondominio(d.db, noCondominio, async (tx) => {
    const [conexao] = await tx.select().from(conexoesBancarias).where(buscar);
    if (!conexao) return [];
    const { novas, baixas } = await selecionar(tx, conexao, agora);
    return [...novas, ...baixas.map((b) => b.cobranca)].map((c) => c.id);
  });
  if (!previa.length) return;
  // Outra transação, com outro papel: o CPF não é lido pelo papel da aplicação.
  const pagadores = await lerPagadores(d, condominioId, previa);

  let caminho: string | null = null;
  try {
    await comCondominio(d.db, noCondominio, async (tx) => {
      // Trava todas as do mesmo tipo: elas dividem a numeração. Sempre na ordem do id.
      await tx
        .select({ id: conexoesBancarias.id })
        .from(conexoesBancarias)
        .where(
          and(
            eq(conexoesBancarias.condominioId, condominioId),
            sql`${conexoesBancarias.provedor} = (select p.provedor from ${conexoesBancarias} p where p.id = ${conexaoId})`,
          ),
        )
        .orderBy(asc(conexoesBancarias.id))
        .for('update');
      const [conexao] = await tx.select().from(conexoesBancarias).where(buscar);
      if (!conexao) return;
      const campos = lerCampos(d.chaves, conexao);
      const { cobranca: cfg } = await lerConfiguracoes(tx, condominioId);
      const { novas, baixas } = await selecionar(tx, conexao, agora);
      const encargos = await encargosDoBoleto(tx, novas, cfg);

      const itens: ItemRemessa[] = [];
      const comum = (c: Cobranca) => ({
        id: c.id,
        seuNumero: seuNumeroDe(c.id),
        valorCentavos: c.valorCentavos,
        vencimento: c.vencimento,
        emissao: diaEmSaoPaulo(c.emitidaEm ?? agora),
      });
      let numero = await proximoNossoNumero(tx, conexao, Number(campos.nossoNumeroInicial ?? 1));
      const registradas: { id: string; nossoNumero: string }[] = [];
      for (const c of novas) {
        // As que chegaram depois da leitura dos pagadores ficam para a próxima.
        const p = pagadores.get(c.id);
        if (!p) continue;
        const recusa = motivoSemBoleto(p, cfg, c);
        if (recusa || 'erro' in p) {
          await tx.update(cobrancas).set({ erroRegistro: recusa }).where(eq(cobrancas.id, c.id));
          continue;
        }
        const nossoNumero = String(numero++);
        registradas.push({ id: c.id, nossoNumero });
        itens.push({
          ...comum(c),
          nossoNumero,
          pagador: p.pagador,
          ...encargos.get(c.id)!,
        });
      }
      const marcas: string[] = [];
      for (const { marca, cobranca: c } of baixas) {
        const p = pagadores.get(c.id);
        if (!p) continue;
        if ('erro' in p) {
          await criarPendencia(
            tx,
            {
              condominioId,
              cobrancaId: c.id,
              eventoId: marca.id,
              descricao: `Não foi possível pedir a baixa do boleto ${c.nossoNumero} na remessa: falta o CPF do responsável financeiro ou o endereço do condomínio. Ele ainda pode ser pago.`,
            },
            agora,
          );
          continue;
        }
        marcas.push(marca.id);
        itens.push({
          ...comum(c),
          nossoNumero: c.nossoNumero!,
          pagador: p.pagador,
          instrucao: 'baixar',
        });
      }
      if (!itens.length) return;

      const [condominio] = await tx
        .select({ cnpj: condominios.cnpj, razaoSocial: condominios.razaoSocial })
        .from(condominios)
        .where(eq(condominios.id, condominioId));
      const sequencial = await proximaRemessa(tx, conexaoId, Number(campos.remessaInicial ?? 1));
      const { nomeArquivo, conteudo } = criarBanco(conexao.provedor, d.ambiente).gerarRemessa!(
        itens,
        {
          banco: conexao.bancoCnab as BancoCnab,
          cnpj: somenteDigitos(condominio!.cnpj),
          nomeEmpresa: condominio!.razaoSocial,
          agencia: campos.agencia!,
          conta: campos.conta!,
          convenio: campos.convenio!,
          carteira: campos.carteira!,
          ...(campos.agenciaDv && { agenciaDv: campos.agenciaDv }),
          ...(campos.contaDv && { contaDv: campos.contaDv }),
          sequencial,
          geradoEm: agora,
        },
      );
      const bytes = Buffer.from(conteudo, 'latin1');
      // Mesmo formato de caminho da API, que só entrega as extensões conhecidas dela.
      const relativo = `${condominioId}/${randomUUID()}.csv`;
      await mkdir(join(d.arquivosDir, condominioId), { recursive: true, mode: 0o750 });
      caminho = join(d.arquivosDir, relativo);
      await writeFile(caminho, bytes, { flag: 'wx', mode: 0o640 });
      const [arquivo] = await tx
        .insert(arquivos)
        .values({
          condominioId,
          nomeOriginal: nomeArquivo,
          caminho: relativo,
          tipoMime: 'text/plain',
          tamanho: bytes.length,
          sha256: createHash('sha256').update(bytes).digest('hex'),
          criadoEm: agora,
        })
        .returning({ id: arquivos.id });
      const [remessa] = await tx
        .insert(remessasCnab)
        .values({
          condominioId,
          conexaoId,
          nomeArquivo,
          arquivoId: arquivo!.id,
          quantidade: itens.length,
          // Quem gera é o sistema (ver a auditoria), mas a coluna exige uma pessoa.
          criadoPor: conexao.criadoPor,
          criadoEm: agora,
        })
        .returning({ id: remessasCnab.id });
      for (const r of registradas)
        await tx
          .update(cobrancas)
          .set({
            provedor: conexao.provedor,
            conexaoId,
            nossoNumero: r.nossoNumero,
            erroRegistro: `Na remessa ${nomeArquivo}: envie o arquivo ao banco e depois importe o retorno.`,
          })
          .where(eq(cobrancas.id, r.id));
      if (marcas.length)
        await tx
          .update(eventosBancarios)
          .set({
            payloadResumido: sql`${eventosBancarios.payloadResumido} || ${JSON.stringify({ remessaId: remessa!.id })}::text::jsonb`,
          })
          .where(inArray(eventosBancarios.id, marcas));
      await auditar(
        tx,
        {
          condominioId,
          usuarioId: null,
          acao: 'banco.remessa_gerada',
          entidade: 'remessa_cnab',
          entidadeId: remessa!.id,
          depois: { nomeArquivo, boletos: registradas.length, baixas: marcas.length },
        },
        agora,
      );
    });
  } catch (e) {
    // A transação foi desfeita: o arquivo (com CPFs) não pode ficar solto no disco.
    if (caminho) await rm(caminho, { force: true });
    if (!(e instanceof ErroBancario)) throw e;
    await comCondominio(d.db, noCondominio, (tx) =>
      tx
        .update(conexoesBancarias)
        .set({ ultimoErro: `Remessa não gerada: ${e.message}`, atualizadoEm: agora })
        .where(eq(conexoesBancarias.id, conexaoId)),
    );
    throw new ErroJob(e.message, { definitivo: true });
  }
}
