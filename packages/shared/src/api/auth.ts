/** Contratos de autenticação, conta (/me), 2FA e push (PRD §5.1, §13.1, §12, §14.7). */
import { z } from 'zod';
import {
  PAPEIS_CONDOMINIO,
  PAPEIS_PLATAFORMA,
  SUBTIPOS_MORADOR,
  CATEGORIAS_NOTIFICACAO,
  CANAIS_NOTIFICACAO,
} from '../dominio.js';
import { CodigoTotp, Cpf, DataHora, Email, Senha, Telefone, Uuid } from './comum.js';

export const ZPapelCondominio = z.enum(PAPEIS_CONDOMINIO);
export const ZPapelPlataforma = z.enum(PAPEIS_PLATAFORMA);
export const ZSubtipoMorador = z.enum(SUBTIPOS_MORADOR);

/* ------------------------------------------------------------------ login */
export const EntrarEntrada = z.object({ email: Email, senha: z.string().min(1).max(200) });

/** `etapa: 'totp'` = a senha confere e falta o código (sessão parcial, sem acesso a dados). */
export const SessaoResposta = z.object({
  etapa: z.enum(['ok', 'totp']),
  usuario: z.object({ id: Uuid, nome: z.string(), papelPlataforma: ZPapelPlataforma }).optional(),
});

/** `email`: a conta nasceu sem senha; o link para criá-la foi enviado ao e-mail do convite. */
export const ConviteAceiteResposta = SessaoResposta.extend({
  etapa: z.enum(['ok', 'totp', 'email']),
});

export const DoisFatoresEntrada = z.union([
  z.object({ codigo: CodigoTotp }),
  z.object({
    codigoRecuperacao: z
      .string()
      .regex(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/, 'Código de recuperação inválido.'),
  }),
]);

/** Conta nova pelo site. A senha só é criada depois, no link enviado ao e-mail. */
export const CadastrarEntrada = z.object({
  nome: z.string().trim().min(2).max(120),
  email: Email,
  aceiteTermos: z.literal(true, { error: 'Aceite os termos para continuar.' }),
});
export const RecuperarEntrada = z.object({ email: Email });
export const RedefinirEntrada = z.object({ token: z.string().min(20).max(200), senha: Senha });
export const AceitarConviteEntrada = z.object({
  token: z.string().min(20).max(200),
  nome: z.string().trim().min(2).max(120),
  /** Obrigatório quando o convite foi gerado sem e-mail (link manual, PRD §6.4). */
  email: Email.optional(),
  /**
   * Obrigatória, menos no convite por link manual para quem ainda não tem conta: aí a senha é
   * criada pelo link enviado ao e-mail do convite (D52). Para conta existente, é a senha dela.
   */
  senha: Senha.optional(),
  cpf: Cpf.optional(),
  telefone: Telefone.optional(),
  aceiteTermos: z.literal(true, { error: 'Aceite os termos para continuar.' }),
});
export const ReautenticarEntrada = z.object({
  senha: z.string().min(1).max(200),
  codigo: CodigoTotp.optional(),
});
export const ReautenticarResposta = z.object({ validoAte: DataHora });

/* --------------------------------------------------------------------- me */
export const MembroResumo = z.object({
  condominioId: Uuid,
  condominioNome: z.string(),
  papel: ZPapelCondominio,
  subtipo: ZSubtipoMorador.nullable(),
  unidadeId: Uuid.nullable(),
  unidadeRotulo: z.string().nullable(),
});

/** Com a sessão parcial (2FA pendente), só `id`, `totpAtivo` e `sessaoVerificada` valem (D61). */
export const MeResposta = z.object({
  id: Uuid,
  nome: z.string(),
  email: z.string(),
  telefone: z.string().nullable(),
  /** CPF sempre mascarado. */
  cpfMascarado: z.string().nullable(),
  papelPlataforma: ZPapelPlataforma,
  totpAtivo: z.boolean(),
  /** 2FA confirmado nesta sessão. */
  sessaoVerificada: z.boolean(),
  ehPrestador: z.boolean(),
  membros: z.array(MembroResumo),
});

export const MeAtualizarEntrada = z
  .object({
    nome: z.string().trim().min(2).max(120).optional(),
    telefone: Telefone.nullable().optional(),
    senhaAtual: z.string().max(200).optional(),
    novaSenha: Senha.optional(),
  })
  .refine((v) => !v.novaSenha || !!v.senhaAtual, {
    message: 'Informe a senha atual para trocar a senha.',
    path: ['senhaAtual'],
  });

export const ExcluirContaEntrada = z.object({
  senha: z.string().min(1).max(200),
  confirmacao: z.literal('EXCLUIR', { error: 'Digite EXCLUIR para confirmar.' }),
});

/** Exportação LGPD (PRD §14.7): JSON com os dados do titular. */
export const ExportarDadosResposta = z.object({
  geradoEm: DataHora,
  dados: z.record(z.string(), z.unknown()),
});

export const PreferenciasNotificacao = z.object({
  categorias: z.partialRecord(z.enum(CATEGORIAS_NOTIFICACAO), z.array(z.enum(CANAIS_NOTIFICACAO))),
  silencio: z.object({ inicio: z.string(), fim: z.string() }),
});
export const PreferenciasResposta = PreferenciasNotificacao;

/* -------------------------------------------------------------------- 2fa */
export const Totp2faIniciarResposta = z.object({
  /** otpauth:// para o QR (o segredo só aparece nesta resposta). */
  urlOtpauth: z.string(),
  segredo: z.string(),
});
export const Totp2faConfirmarEntrada = z.object({ codigo: CodigoTotp });
export const Totp2faConfirmarResposta = z.object({
  /** 10 códigos de recuperação, mostrados uma única vez (hash no banco). */
  codigosRecuperacao: z.array(z.string()).length(10),
});
export const Totp2faDesativarEntrada = z.object({
  senha: z.string().min(1).max(200),
  codigo: CodigoTotp,
});
export const Totp2faStatusResposta = z.object({
  ativo: z.boolean(),
  obrigatorio: z.boolean(),
  codigosRestantes: z.number().int().min(0),
});

/* ------------------------------------------------------------------- push */
/**
 * Lição R1-06 do Fuse Aprova: o endpoint de push só pode ser de um serviço conhecido
 * (FCM, Mozilla, Apple, Microsoft). Nunca uma URL arbitrária (SSRF).
 */
export const ORIGENS_PUSH = [
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
  'notify.windows.com',
] as const;

export function endpointPushValido(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return ORIGENS_PUSH.some((o) => host === o || host.endsWith(`.${o}`));
}

export const PushInscreverEntrada = z.object({
  endpoint: z
    .string()
    .max(1000)
    .refine(endpointPushValido, 'Serviço de notificação não reconhecido.'),
  chaves: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
});
export const PushRemoverEntrada = z.object({ endpoint: z.string().max(1000) });
export const VapidResposta = z.object({ chavePublica: z.string() });
