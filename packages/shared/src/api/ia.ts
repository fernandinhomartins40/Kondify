/**
 * Contratos da IA assistiva (PRD §11). A IA só SUGERE; nada é gravado sem confirmação humana.
 * Saídas estruturadas são validadas por estes schemas antes de chegar ao cliente.
 */
import { z } from 'zod';
import { Centavos, Texto, Uuid } from './comum.js';

export const LerDocumentoEntrada = z.object({ arquivoId: Uuid });
export const LerDocumentoResposta = z.object({
  fornecedor: z.string().nullable(),
  documento: z.string().nullable(),
  valorCentavos: Centavos.nullable(),
  vencimento: z.string().nullable(),
  linhaDigitavel: z.string().nullable(),
  planoContaSugeridoId: Uuid.nullable(),
  confianca: z.number().min(0).max(1),
});
export const RascunhoAtaEntrada = z.object({
  assembleiaId: Uuid,
  anotacoes: z.string().max(50_000).default(''),
});
export const RascunhoComunicadoEntrada = z.object({
  assunto: Texto(500),
  tipo: z.enum(['comunicado', 'relatorio_mensal']).default('comunicado'),
  competencia: z.string().optional(),
});
export const RascunhoResposta = z.object({ texto: z.string() });
export const AssistenteEntrada = z.object({ pergunta: Texto(1000) });
export const AssistenteResposta = z.object({
  resposta: z.string(),
  citacoes: z.array(z.object({ documentoId: Uuid, titulo: z.string(), trecho: z.string() })),
});
