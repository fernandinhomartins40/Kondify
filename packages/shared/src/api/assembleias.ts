/** Contratos de assembleia digital e assinatura eletrônica (PRD §9). */
import { z } from 'zod';
import {
  MODALIDADES_ASSEMBLEIA,
  OPCOES_VOTO,
  STATUS_ASSEMBLEIA,
  STATUS_ITEM_ASSEMBLEIA,
  STATUS_PEDIDO_FALA,
  STATUS_PROCURACAO,
  TIPOS_ASSEMBLEIA,
  TIPOS_PROCURACAO,
  TIPOS_QUORUM,
} from '../dominio.js';
import { ArquivoRef, DataHora, Texto, TextoOpcional, Uuid } from './comum.js';

export const ItemPautaEntrada = z
  .object({
    titulo: Texto(300),
    descricao: TextoOpcional(5000),
    quorum: z.enum(TIPOS_QUORUM),
    /** Só para `personalizado`: fração mínima em pontos-base (6667 = 66,67%). */
    quorumPersonalizadoPontosBase: z.number().int().min(1).max(10_000).optional(),
    secreto: z.boolean().default(false),
    opcoes: z.array(Texto(100)).min(2).max(20).optional(),
    encerraEm: DataHora.optional(),
  })
  .refine((v) => v.quorum !== 'personalizado' || v.quorumPersonalizadoPontosBase !== undefined, {
    message: 'Informe o quórum personalizado.',
    path: ['quorumPersonalizadoPontosBase'],
  });

export const AssembleiaEntrada = z.object({
  tipo: z.enum(TIPOS_ASSEMBLEIA),
  titulo: Texto(200),
  dataHora: DataHora,
  modalidade: z.enum(MODALIDADES_ASSEMBLEIA),
  instrucoes: TextoOpcional(5000),
  /** Vídeo externo (Jitsi, Meet, Zoom): só https (PRD §9.2, D5). */
  linkVideo: z.string().url().startsWith('https://', 'Use um link https.').max(500).optional(),
  pauta: z.array(ItemPautaEntrada).min(1).max(50),
  anexoIds: z.array(Uuid).max(20).default([]),
  /** Votação assíncrona: até 60 dias (sessão permanente, CC art. 1.354-A). */
  encerraEm: DataHora.optional(),
  confirmouRequisitosLegais: z.literal(true, {
    error: 'Confirme os requisitos da assembleia eletrônica.',
  }),
});

export const ResultadoItem = z.object({
  pesoTotalVotante: z.string(),
  porOpcao: z.array(z.object({ opcao: z.string(), peso: z.string(), votos: z.number().int() })),
  abstencoes: z.number().int(),
  quorumAtingido: z.boolean(),
  aprovado: z.boolean().nullable(),
});

export const ItemPautaResposta = z.object({
  id: Uuid,
  ordem: z.number().int(),
  titulo: z.string(),
  descricao: z.string().nullable(),
  quorum: z.enum(TIPOS_QUORUM),
  secreto: z.boolean(),
  opcoes: z.array(z.string()),
  status: z.enum(STATUS_ITEM_ASSEMBLEIA),
  encerraEm: DataHora.nullable(),
  resultado: ResultadoItem.nullable(),
  /** Voto da unidade do usuário (nunca em item secreto). */
  meuVoto: z.string().nullable(),
});

export const AssembleiaResposta = z.object({
  id: Uuid,
  tipo: z.enum(TIPOS_ASSEMBLEIA),
  titulo: z.string(),
  dataHora: DataHora,
  modalidade: z.enum(MODALIDADES_ASSEMBLEIA),
  status: z.enum(STATUS_ASSEMBLEIA),
  instrucoes: z.string().nullable(),
  linkVideo: z.string().nullable(),
  convocadaEm: DataHora.nullable(),
  encerraEm: DataHora.nullable(),
  itens: z.array(ItemPautaResposta),
  /** Anexos do edital: quem vê a assembleia pode baixá-los (`arquivoBaixar`). */
  anexos: z.array(ArquivoRef),
  ataDocumentoId: Uuid.nullable(),
});

export const PresencaResposta = z.object({
  unidadeId: Uuid,
  unidadeRotulo: z.string(),
  nome: z.string(),
  peso: z.string(),
  em: DataHora,
});
export const PresencaEntrada = z.object({ unidadeId: Uuid });
export const PedidoFalaResposta = z.object({
  id: Uuid,
  nome: z.string(),
  status: z.enum(STATUS_PEDIDO_FALA),
  em: DataHora,
});
export const PedidoFalaAtualizarEntrada = z.object({ status: z.enum(STATUS_PEDIDO_FALA) });
export const ChatEntrada = z.object({ texto: Texto(1000) });

export const VotarEntrada = z.object({ unidadeId: Uuid, opcao: z.string().min(1).max(100) });
export const VotoResposta = z.object({
  itemId: Uuid,
  unidadeId: Uuid,
  opcao: z.string().nullable(),
  /** Item secreto: só o comprovante de participação. */
  comprovante: z.string().nullable(),
  em: DataHora,
});
export const OPCOES_PADRAO_VOTO = OPCOES_VOTO;

export const ProcuracaoEntrada = z
  .object({
    unidadeId: Uuid,
    procuradorUsuarioId: Uuid.optional(),
    tipo: z.enum(TIPOS_PROCURACAO),
    arquivoId: Uuid.optional(),
  })
  .refine((v) => v.tipo !== 'pdf' || !!v.arquivoId, {
    message: 'Envie o PDF da procuração.',
    path: ['arquivoId'],
  })
  .refine((v) => v.tipo !== 'digital' || !!v.procuradorUsuarioId, {
    message: 'Escolha o procurador.',
    path: ['procuradorUsuarioId'],
  });
export const ProcuracaoResposta = z.object({
  id: Uuid,
  unidadeId: Uuid,
  outorganteNome: z.string(),
  procuradorNome: z.string().nullable(),
  tipo: z.enum(TIPOS_PROCURACAO),
  status: z.enum(STATUS_PROCURACAO),
});
export const ValidarProcuracaoEntrada = z.object({
  valida: z.boolean(),
  motivo: TextoOpcional(500),
});

export const AtaRascunhoEntrada = z.object({ conteudo: Texto(200_000) });
export const AtaResposta = z.object({
  conteudo: z.string(),
  documentoId: Uuid.nullable(),
  hashSha256: z.string().nullable(),
  signatariosPendentes: z.array(z.string()),
});
export const AtaFinalizarEntrada = z.object({
  signatarioUsuarioIds: z.array(Uuid).min(1).max(500),
});

/** Evento do SSE `GET /assembleias/:id/eventos` (PRD §9.2, plano §6.3). */
export const EventoAssembleia = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('presenca'), presentes: z.number().int(), pesoPresente: z.string() }),
  z.object({ tipo: z.literal('fala'), fila: z.array(PedidoFalaResposta) }),
  z.object({ tipo: z.literal('item'), itemId: Uuid, status: z.enum(STATUS_ITEM_ASSEMBLEIA) }),
  z.object({ tipo: z.literal('resultado'), itemId: Uuid, resultado: ResultadoItem }),
  z.object({
    tipo: z.literal('chat'),
    id: Uuid,
    autor: z.string(),
    texto: z.string(),
    em: DataHora,
  }),
  z.object({ tipo: z.literal('status'), status: z.enum(STATUS_ASSEMBLEIA) }),
]);
export type EventoAssembleia = z.infer<typeof EventoAssembleia>;

/* --------------------------------------------------- assinatura eletrônica */
export const SolicitarCodigoAssinaturaEntrada = z.object({
  canal: z.enum(['email', 'whatsapp']).default('email'),
});
export const SolicitarCodigoAssinaturaResposta = z.object({
  enviadoPara: z.string(),
  expiraEm: DataHora,
});
export const AssinarEntrada = z.object({
  codigo: z.string().regex(/^\d{6}$/, 'O código tem 6 dígitos.'),
  /** Hash que o usuário viu na tela; o servidor confere com o do documento. */
  hashSha256: z.string().regex(/^[0-9a-f]{64}$/),
  aceite: z.literal(true, { error: 'Confirme que leu e concorda com o documento.' }),
});
export const AssinaturaResposta = z.object({
  id: Uuid,
  documentoId: Uuid,
  codigoVerificacao: z.string(),
  assinadoEm: DataHora,
});
export const VerificarParams = z.object({
  codigo: z.string().regex(/^[A-Z0-9-]{8,40}$/, 'Código inválido.'),
});
/** Verificação pública: sem dados financeiros, CPF mascarado (PRD §5.1). */
export const VerificacaoResposta = z.object({
  valido: z.boolean(),
  titulo: z.string(),
  hashSha256: z.string(),
  condominio: z.string(),
  signatarios: z.array(
    z.object({
      nome: z.string(),
      cpfMascarado: z.string().nullable(),
      assinadoEm: DataHora,
      metodo: z.string(),
    }),
  ),
});
