/**
 * Retorno CNAB (PRD §8.3, §8.4). É local, sem rede: roda inteiro na transação da requisição, e um
 * erro no meio desfaz tudo. O mesmo arquivo é recusado pelo hash, e cada linha só vale uma vez.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { ErroBancario, LAYOUTS, type BancoCnab, type EventoBancario } from '@kondify/bancos';
import { schema, type Transacao } from '@kondify/db';
import { criarBanco } from '@kondify/financeiro/bancosConexao';
import { gravarEventos, processarEvento, travarDoLote } from '@kondify/financeiro/bancosEventos';
import { ehCnab, type Ambiente } from '@kondify/financeiro/financeiroBanco';
import { somenteDigitos } from '@kondify/shared';
import { falha } from '../http/erros.js';
import { avisarPagamentos } from './avisosFinanceiro.js';

const { arquivos, condominios, conexoesBancarias, eventosBancarios, retornosCnab } = schema;

/** Cada evento custa algumas consultas, e a resposta precisa sair antes do limite do nginx (60 s). */
const MAXIMO_DE_EVENTOS = 2000;
export const LIMITE_RETORNO_BYTES = 5 * 1024 * 1024;

export type Retorno = typeof retornosCnab.$inferSelect;

/**
 * Confere se o arquivo é deste banco e deste condomínio. Dois condomínios do mesmo síndico têm a
 * mesma numeração (1, 2, 3…): o arquivo trocado daria baixa nas cobranças erradas.
 */
function conferirDono(texto: string, provedor: string, banco: BancoCnab, cnpj: string): void {
  const linhas = texto.split(/\r?\n/).filter((l) => l.trim());
  const codigo = provedor === 'cnab240' ? linhas[0]?.slice(0, 3) : linhas[0]?.slice(76, 79);
  if (codigo !== LAYOUTS[banco].codigo)
    throw falha('validacao', 'Este retorno é de outro banco. Escolha a conexão certa.');
  const donos =
    provedor === 'cnab240'
      ? linhas.slice(0, 1).map((l) => l.slice(18, 32))
      : linhas.filter((l) => l.startsWith('1')).map((l) => l.slice(3, 17));
  if (donos.some((d) => d !== cnpj))
    throw falha('validacao', 'Este retorno é de outro CNPJ, e não deste condomínio.');
}

export async function processarRetorno(
  tx: Transacao,
  condominioId: string,
  pedido: {
    conexaoId: string;
    arquivo: typeof arquivos.$inferSelect;
    conteudo: Buffer;
    usuarioId: string;
  },
  agora: Date,
  ambiente: Ambiente,
): Promise<Retorno> {
  const { conexaoId, arquivo, conteudo, usuarioId } = pedido;
  // A trava põe em fila dois envios ao mesmo tempo: o segundo enxerga o primeiro.
  const [conexao] = await tx
    .select()
    .from(conexoesBancarias)
    .where(eq(conexoesBancarias.id, conexaoId))
    .for('update');
  if (!conexao || conexao.status === 'desativada' || !ehCnab(conexao.provedor))
    throw falha('validacao', 'Escolha uma conexão CNAB ativa.', {
      conexaoId: 'Conexão inválida.',
    });
  const [repetido] = await tx
    .select({ id: retornosCnab.id })
    .from(retornosCnab)
    .innerJoin(arquivos, eq(arquivos.id, retornosCnab.arquivoId))
    .where(and(eq(retornosCnab.conexaoId, conexaoId), eq(arquivos.sha256, arquivo.sha256)))
    .limit(1);
  if (repetido)
    throw falha('conflito', 'Este arquivo de retorno já foi processado. Nada foi alterado.');

  // Alguns bancos terminam o arquivo com o byte 0x1A (fim de arquivo do DOS).
  const bruto = conteudo.toString('latin1').trimEnd();
  const texto = bruto.endsWith('\x1a') ? bruto.slice(0, -1) : bruto;
  let eventos: EventoBancario[];
  try {
    eventos = criarBanco(conexao.provedor, ambiente).lerRetorno!(texto);
  } catch (e) {
    if (e instanceof ErroBancario) throw falha('validacao', e.message);
    throw e;
  }
  const [c] = await tx
    .select({ cnpj: condominios.cnpj })
    .from(condominios)
    .where(eq(condominios.id, condominioId));
  conferirDono(texto, conexao.provedor, conexao.bancoCnab as BancoCnab, somenteDigitos(c!.cnpj));
  if (eventos.length > MAXIMO_DE_EVENTOS)
    throw falha('validacao', `O retorno tem mais de ${MAXIMO_DE_EVENTOS} ocorrências.`);

  await travarDoLote(tx, conexao, eventos);
  const novos = await gravarEventos(tx, conexao, eventos, agora);
  const baixados: string[] = [];
  let pendencias = 0;
  for (const e of novos) {
    const r = await processarEvento(tx, conexao, e.id, agora, ambiente);
    if (r === 'baixada') baixados.push(e.id);
    if (r === 'pendencia') pendencias++;
  }
  const baixas = baixados.length;
  if (baixas) {
    const pagas = await tx
      .select({ cobrancaId: eventosBancarios.cobrancaId })
      .from(eventosBancarios)
      .where(inArray(eventosBancarios.id, baixados));
    await avisarPagamentos(
      { tx, condominio: { id: condominioId }, usuario: { id: usuarioId }, agora },
      pagas.flatMap((p) => p.cobrancaId ?? []),
    );
  }
  const [retorno] = await tx
    .insert(retornosCnab)
    .values({
      condominioId,
      conexaoId,
      nomeArquivo: arquivo.nomeOriginal.replace(/\.csv$/i, ''),
      arquivoId: arquivo.id,
      eventos: novos.length,
      baixas,
      pendencias,
      criadoPor: usuarioId,
      criadoEm: agora,
    })
    .returning();
  return retorno!;
}
