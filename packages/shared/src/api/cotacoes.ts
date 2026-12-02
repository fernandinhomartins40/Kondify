/** Contratos de cotações, prestadores e avaliações (PRD §10.8, §5.5). */
import { z } from 'zod';
import { STATUS_CONVITE_COTACAO, STATUS_COTACAO, STATUS_PROPOSTA } from '../dominio.js';
import {
  ArquivoRef,
  Centavos,
  CentavosPositivo,
  CpfOuCnpj,
  DataHora,
  Dia,
  Email,
  Telefone,
  Texto,
  TextoOpcional,
  Uuid,
} from './comum.js';

export const CotacaoEntrada = z.object({
  titulo: Texto(200),
  descricao: Texto(10_000),
  prazoResposta: Dia,
  itens: z
    .array(z.object({ descricao: Texto(300), quantidade: z.number().int().min(1).max(100_000) }))
    .max(100)
    .default([]),
  anexoIds: z.array(Uuid).max(10).default([]),
  itemManutencaoId: Uuid.optional(),
});
export const CotacaoResposta = z.object({
  id: Uuid,
  titulo: z.string(),
  descricao: z.string(),
  prazoResposta: z.string(),
  status: z.enum(STATUS_COTACAO),
  anexos: z.array(ArquivoRef),
  convites: z.array(
    z.object({ id: Uuid, prestadorNome: z.string(), status: z.enum(STATUS_CONVITE_COTACAO) }),
  ),
  propostas: z.array(
    z.object({
      id: Uuid,
      prestadorNome: z.string(),
      valorCentavos: Centavos,
      prazoDias: z.number().int(),
      validade: z.string(),
      condicoes: z.string().nullable(),
      status: z.enum(STATUS_PROPOSTA),
    }),
  ),
});
export const ConviteCotacaoEntrada = z
  .object({
    prestadorId: Uuid.optional(),
    novo: z.object({ nome: Texto(200), email: Email, telefone: Telefone.optional() }).optional(),
  })
  .refine((v) => !!v.prestadorId !== !!v.novo, {
    message: 'Escolha um prestador cadastrado ou informe um novo.',
  });
export const EscolherPropostaEntrada = z.object({ propostaId: Uuid });

/* ---------------------------------------------------------- área do prestador */
export const PrestadorCadastroEntrada = z.object({
  token: z.string().min(20).max(200),
  nome: Texto(200),
  documento: CpfOuCnpj,
  email: Email,
  telefone: Telefone,
  senha: z.string().min(10).max(200),
  aceiteTermos: z.literal(true, { error: 'Aceite os termos para continuar.' }),
});
export const PrestadorCotacaoResposta = z.object({
  id: Uuid,
  condominioNome: z.string(),
  titulo: z.string(),
  descricao: z.string(),
  prazoResposta: z.string(),
  anexos: z.array(ArquivoRef),
  minhaProposta: z
    .object({ id: Uuid, valorCentavos: Centavos, status: z.enum(STATUS_PROPOSTA) })
    .nullable(),
});
export const PropostaEntrada = z.object({
  cotacaoId: Uuid,
  valorCentavos: CentavosPositivo,
  prazoDias: z.number().int().min(1).max(3650),
  validade: Dia,
  condicoes: TextoOpcional(5000),
  anexoId: Uuid.optional(),
});
export const PropostaResposta = z.object({
  id: Uuid,
  cotacaoId: Uuid,
  valorCentavos: Centavos,
  status: z.enum(STATUS_PROPOSTA),
  enviadaEm: DataHora,
});

export const AvaliacaoEntrada = z.object({
  prestadorId: Uuid,
  contratoId: Uuid,
  nota: z.number().int().min(1).max(5),
  comentario: TextoOpcional(2000),
});
export const AvaliacaoResposta = z.object({
  id: Uuid,
  prestadorId: Uuid,
  nota: z.number().int(),
  comentario: z.string().nullable(),
  criadoEm: DataHora,
});
export const PrestadorResposta = z.object({
  id: Uuid,
  nome: z.string(),
  documento: z.string(),
  email: z.string(),
  notaMedia: z.number().nullable(),
});
