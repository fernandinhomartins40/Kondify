/**
 * Rascunhos e assistente com IA (PRD §11). Cada handler junta os dados e reserva o uso na transação
 * da rota; a chamada ao Fusai só acontece depois do commit (`depoisDoCommit`).
 *
 * `iaLerDocumento` segue sem handler (501, D54): o formato de imagem e PDF do Fusai não está confirmado,
 * e não há como ocultar CPF e dados bancários dentro de uma imagem.
 */
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { schema } from '@kondify/db';
import { formatarCompetencia, formatarReais } from '@kondify/shared';
import { Competencia, ROTAS } from '@kondify/shared/api';
import { falha } from '../http/erros.js';
import type { Handlers } from '../http/registrar.js';
import { rascunhoAta } from '../servicos/assembleiasDocumentos.js';
import { jaPublicado } from '../servicos/comunidadeLeitura.js';
import { montarBalancete } from '../servicos/financeiroBalancete.js';
import {
  SEM_RESPOSTA,
  exigirIa,
  ocultarDados,
  pedirJson,
  reservarUso,
  responderComFonte,
  type Fonte,
} from '../servicos/ia.js';

const { assembleias, comunicados } = schema;

const Rascunho = z.object({ texto: z.string().min(1).max(20_000) });

/** Limites do contexto do assistente. */
const MAX_COMUNICADOS = 30;
const MAX_POR_COMUNICADO = 2000;

const RespostaAssistente = z.object({
  resposta: z.string().min(1).max(3000),
  fonte: z.number().int().nullable(),
  trecho: z.string().max(500),
});

export const handlersIa: Handlers = {
  /**
   * A IA só escreve o relato das discussões. Presenças, pauta e resultados vêm do sistema, e os
   * nomes e unidades dos presentes não são enviados.
   */
  async iaRascunhoAta(ctx) {
    const { assembleiaId, anotacoes } = ctx.corpo;
    const { fusai, limiteDiario } = await exigirIa(ctx.tx, ctx.deps.config, ctx.condominio.id);
    const [a] = await ctx.tx.select().from(assembleias).where(eq(assembleias.id, assembleiaId));
    if (!a) throw falha('nao_encontrado');
    if (a.status !== 'encerrada' && a.status !== 'ata_em_redacao')
      throw falha('estado_invalido', 'O rascunho só pode ser feito depois do encerramento.');
    if (!anotacoes.trim()) {
      const erro = 'Escreva as anotações da assembleia para a IA organizar.';
      throw falha('validacao', erro, { anotacoes: erro });
    }
    const base = await rascunhoAta(ctx.tx, a);
    const [antes, fim] = base.split('# Encerramento');
    const pauta = antes!.split('# Pauta e deliberações')[1] ?? '';
    await reservarUso(ctx.tx, ctx.condominio.id, 'rascunho_ata', limiteDiario, ctx.agora);
    ctx.req.depoisDoCommit = async () => {
      const { texto } = await pedirJson(
        fusai,
        'organize as anotações no relato das discussões de uma assembleia, na ordem da pauta. Não escreva presenças, votos nem resultados: o sistema já os inclui. Formato: {"texto": "..."}',
        `PAUTA E RESULTADOS:\n${pauta}\n\nANOTAÇÕES:\n${anotacoes}`,
        Rascunho,
      );
      return ROTAS.iaRascunhoAta.resposta.parse({
        texto: `${antes}# Relato das discussões (rascunho da IA: revise)\n${texto}\n\n# Encerramento${fim ?? ''}`,
      });
    };
    return { texto: '' };
  },

  async iaRascunhoComunicado(ctx) {
    const { assunto, tipo, competencia } = ctx.corpo;
    const condominioId = ctx.condominio.id;
    const { fusai, limiteDiario } = await exigirIa(ctx.tx, ctx.deps.config, condominioId);
    let dados = `ASSUNTO:\n${assunto}`;
    let numeros = '';
    if (tipo === 'relatorio_mensal') {
      const mes = Competencia.safeParse(competencia);
      if (!mes.success) {
        const erro = 'Informe o mês do relatório.';
        throw falha('validacao', erro, { competencia: erro });
      }
      // Só totais por grupo: nada de unidade, saldo por conta ou inadimplência.
      const b = await montarBalancete(ctx.tx, condominioId, mes.data);
      const linhas = (titulo: string, grupos: typeof b.receitas) => [
        `${titulo}:`,
        ...(grupos.length
          ? grupos.map((g) => `- ${g.grupo}: ${formatarReais(g.valorCentavos)}`)
          : ['- nenhum lançamento']),
      ];
      numeros = [
        `Números do sistema (${formatarCompetencia(mes.data)})`,
        ...linhas('Receitas', b.receitas),
        ...linhas('Despesas', b.despesas),
      ].join('\n');
      dados += `\n\n${numeros}`;
    }
    await reservarUso(ctx.tx, condominioId, 'rascunho_comunicado', limiteDiario, ctx.agora);
    ctx.req.depoisDoCommit = async () => {
      const { texto } = await pedirJson(
        fusai,
        numeros
          ? 'explique aos moradores, em linguagem simples, o relatório do mês. Não faça contas nem cite valores que não estejam nos dados. Formato: {"texto": "..."}'
          : 'escreva o rascunho de um comunicado aos moradores sobre o assunto. Formato: {"texto": "..."}',
        dados,
        Rascunho,
      );
      // Os números oficiais vão sempre junto: a IA pode errar ao repeti-los.
      return ROTAS.iaRascunhoComunicado.resposta.parse({
        texto: numeros ? `${texto}\n\n${numeros}` : texto,
      });
    };
    return { texto: '' };
  },

  /**
   * shortcut: usa só os comunicados mais recentes para todos. A convenção e o regimento são PDFs, e
   * não há extração de texto. Quando houver, filtrar por `documentosVisiveis` e citar o documento.
   */
  async iaAssistente(ctx) {
    const condominioId = ctx.condominio.id;
    const { fusai, limiteDiario } = await exigirIa(ctx.tx, ctx.deps.config, condominioId);
    const { pergunta } = ctx.corpo;
    const linhas = await ctx.tx
      .select({ titulo: comunicados.titulo, texto: comunicados.corpo })
      .from(comunicados)
      .where(and(eq(comunicados.publico, 'todos'), jaPublicado(ctx.agora)))
      .orderBy(desc(comunicados.publicadoEm), desc(comunicados.id))
      .limit(MAX_COMUNICADOS);
    // Sem nada para consultar, não gasta o uso nem envia a pergunta.
    if (!linhas.length) return { resposta: SEM_RESPOSTA, citacoes: [] };
    // Oculta antes: o trecho citado é conferido contra o mesmo texto que a IA recebeu.
    const fontes: Fonte[] = linhas.map((l) => ({
      titulo: ocultarDados(l.titulo),
      texto: ocultarDados(l.texto).slice(0, MAX_POR_COMUNICADO),
    }));
    await reservarUso(ctx.tx, condominioId, 'assistente', limiteDiario, ctx.agora);
    ctx.req.depoisDoCommit = async () => {
      const r = await pedirJson(
        fusai,
        'responda à pergunta do morador só com base nos comunicados numerados. Em "fonte", ponha o número do comunicado usado; em "trecho", copie exatamente a parte dele que responde. Se a resposta não estiver neles, use "fonte": null e "trecho": "". Nunca fale de dívidas, pagamentos ou dados pessoais de ninguém. Formato: {"resposta": "...", "fonte": 1, "trecho": "..."}',
        `${fontes.map((f, i) => `COMUNICADO ${i + 1}: ${f.titulo}\n${f.texto}`).join('\n\n')}\n\nPERGUNTA:\n${pergunta}`,
        RespostaAssistente,
      );
      return ROTAS.iaAssistente.resposta.parse({
        resposta: responderComFonte(fontes, r),
        citacoes: [],
      });
    };
    return { resposta: '', citacoes: [] };
  },
};
