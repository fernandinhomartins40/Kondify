/**
 * Peças comuns dos contratos da API (prefixo /api), no formato do Fuse Aprova.
 *
 * - Entradas: `*Entrada` (corpo), `*Query` (query string, com coerção) e `*Params`.
 * - Respostas: `*Resposta`. Datas e horas em ISO 8601; dias 'AAAA-MM-DD'; competência 'AAAA-MM'.
 * - Dinheiro: sempre centavos inteiros (`Centavos`).
 * - Listas: paginação por cursor (plano §10.3).
 * - Erros: `{ erro, codigo?, campos? }` com mensagem pronta para o usuário, em português.
 */
import { z } from 'zod';
import { ehCompetenciaValida, ehDiaValido } from '../datas.js';
import { cnpjValido, cpfValido, somenteDigitos } from '../documentos/documentos.js';

/* ------------------------------------------------------------------ erros */

export const CODIGOS_ERRO = {
  validacao: 400,
  token_invalido: 400,
  codigo_invalido: 400,
  credenciais_invalidas: 401,
  nao_autenticado: 401,
  webhook_invalido: 401,
  assinatura_vencida: 402,
  proibido: 403,
  '2fa_obrigatorio': 403,
  '2fa_pendente': 403,
  reautenticar: 403,
  condominio_invalido: 403,
  nao_encontrado: 404,
  conflito: 409,
  mes_fechado: 409,
  lancamento_imutavel: 409,
  estado_invalido: 409,
  fracoes_invalidas: 422,
  quorum_invalido: 422,
  voto_bloqueado: 403,
  arquivo_invalido: 415,
  arquivo_grande: 413,
  limite_requisicoes: 429,
  conta_bloqueada: 429,
  banco_indisponivel: 503,
  provedor_indisponivel: 502,
  ia_desligada: 503,
  nao_implementado: 501,
  interno: 500,
} as const;
export type CodigoErro = keyof typeof CODIGOS_ERRO;

export const MENSAGENS_ERRO: Record<CodigoErro, string> = {
  validacao: 'Confira os campos destacados.',
  token_invalido: 'Este link é inválido ou expirou. Peça um novo.',
  codigo_invalido: 'Código inválido ou expirado.',
  // Neutra de propósito: não revela se o e-mail existe (lição R1-08).
  credenciais_invalidas: 'E-mail ou senha incorretos.',
  nao_autenticado: 'Entre na sua conta para continuar.',
  webhook_invalido: 'Requisição não autorizada.',
  assinatura_vencida:
    'A assinatura do Kondify deste condomínio está vencida. As ações de escrita voltam depois da regularização.',
  proibido: 'Você não tem permissão para isso.',
  '2fa_obrigatorio': 'Ative a verificação em duas etapas para acessar os dados do condomínio.',
  '2fa_pendente': 'Digite o código do app autenticador para continuar.',
  reautenticar: 'Por segurança, confirme sua senha e o código do app autenticador.',
  condominio_invalido: 'Selecione um condomínio do qual você participa.',
  nao_encontrado: 'Não encontramos o que você procurou.',
  conflito: 'Essa ação não pode ser feita agora.',
  mes_fechado: 'Este mês está fechado. Faça um estorno com data de hoje e justificativa.',
  lancamento_imutavel: 'Lançamentos não podem ser editados nem apagados. Faça um estorno.',
  estado_invalido: 'Essa ação não é permitida na situação atual.',
  fracoes_invalidas: 'A soma das frações ideais precisa ser 1,000000 para ratear por fração.',
  quorum_invalido: 'Quórum inválido para este item.',
  voto_bloqueado:
    'Sua unidade tem cobranças em aberto. Pela convenção, o voto fica liberado depois da regularização. Ver cobranças.',
  arquivo_invalido: 'Tipo de arquivo não permitido.',
  arquivo_grande: 'O arquivo é maior que o permitido.',
  limite_requisicoes: 'Muitas tentativas. Espere alguns minutos e tente de novo.',
  conta_bloqueada: 'Muitas tentativas. Por segurança, o acesso ficou bloqueado por alguns minutos.',
  banco_indisponivel: 'O sistema está temporariamente indisponível. Tente de novo em instantes.',
  provedor_indisponivel: 'O banco não respondeu agora. Tente de novo em alguns minutos.',
  ia_desligada: 'O assistente de IA não está disponível neste condomínio.',
  nao_implementado: 'Este recurso ainda está em implementação.',
  interno: 'Algo deu errado do nosso lado. Tente de novo em instantes.',
};

/** Formato de erro de toda a API. */
export const ErroApi = z.object({
  erro: z.string(),
  codigo: z.string().optional(),
  campos: z.record(z.string(), z.string()).optional(),
});
export type ErroApi = z.infer<typeof ErroApi>;

export function erroApi(
  codigo: CodigoErro,
  erro?: string,
  campos?: Record<string, string>,
): ErroApi {
  return { erro: erro ?? MENSAGENS_ERRO[codigo], codigo, ...(campos ? { campos } : {}) };
}

/** Converte um ZodError em `{ erro, codigo: 'validacao', campos }`. */
export function erroDeValidacao(e: z.ZodError): ErroApi {
  const campos: Record<string, string> = {};
  for (const issue of e.issues) {
    const chave = issue.path.join('.') || '_';
    if (!(chave in campos)) campos[chave] = issue.message;
  }
  const primeira = e.issues[0]?.message;
  return erroApi('validacao', e.issues.length === 1 && primeira ? primeira : undefined, campos);
}

/* --------------------------------------------------------------- cabeçalhos */

/** Condomínio ativo da requisição, validado contra `membros` (PRD §13.2). */
export const HEADER_CONDOMINIO = 'x-condominio';
/** CSRF: toda mutação exige este cabeçalho (plano §9.1.12). */
export const HEADER_CSRF = 'x-requested-with';
export const VALOR_HEADER_CSRF = 'kondify';
export const NOME_COOKIE_SESSAO = 'kondify_sessao';
export const HEADER_WEBHOOK_ASAAS = 'asaas-access-token';

/* --------------------------------------------------------------- primitivos */

export const Uuid = z.string().uuid('Identificador inválido.');
export const DataHora = z.string().datetime({ offset: true });
export const Dia = z.string().refine(ehDiaValido, 'Data inválida (use AAAA-MM-DD).');
export const Competencia = z
  .string()
  .refine(ehCompetenciaValida, 'Competência inválida (use AAAA-MM).');
export const Hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Horário inválido (use HH:MM).');

/** Centavos inteiros (PRD §2.3). */
export const Centavos = z.number().int('Valor em centavos inteiros.').safe();
export const CentavosPositivo = Centavos.min(1, 'O valor precisa ser maior que zero.');
export const CentavosNaoNegativo = Centavos.min(0, 'O valor não pode ser negativo.');
/** Percentual em pontos-base (1% = 100). */
export const PontosBase = z.number().int().min(0).max(100_000);
/** Fração ideal com até 6 casas, como texto decimal (numeric(9,6) no banco). */
export const FracaoIdeal = z
  .string()
  .regex(
    /^(0(\.\d{1,6})?|1(\.0{1,6})?)$/,
    'Fração ideal entre 0 e 1, com até 6 casas (ex.: 0.012345).',
  );

export const Email = z.string().trim().toLowerCase().email('E-mail inválido.').max(254);
export const Senha = z
  .string()
  .min(10, 'A senha precisa ter pelo menos 10 caracteres.')
  .max(200, 'Senha longa demais.');
export const Cpf = z.string().transform(somenteDigitos).refine(cpfValido, 'CPF inválido.');
export const Cnpj = z.string().transform(somenteDigitos).refine(cnpjValido, 'CNPJ inválido.');
export const CpfOuCnpj = z
  .string()
  .transform(somenteDigitos)
  .refine((v) => cpfValido(v) || cnpjValido(v), 'CPF ou CNPJ inválido.');
export const Telefone = z
  .string()
  .transform(somenteDigitos)
  .refine((v) => v.length >= 10 && v.length <= 13, 'Telefone inválido.');
export const CodigoTotp = z.string().regex(/^\d{6}$/, 'O código tem 6 dígitos.');
export const Texto = (max = 500) => z.string().trim().min(1, 'Campo obrigatório.').max(max);
export const TextoOpcional = (max = 2000) => z.string().trim().max(max).optional();

export const IdParams = z.object({ id: Uuid });
export type IdParams = z.infer<typeof IdParams>;
export const TokenParams = z.object({ token: z.string().min(20).max(200) });

export const OkResposta = z.object({ ok: z.literal(true) });
export type OkResposta = z.infer<typeof OkResposta>;

/** Booleano vindo de query string. */
export const BoolQuery = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

/** Paginação por cursor (plano §10.3). O cursor é opaco para o cliente. */
export const CursorQuery = z.object({
  cursor: z.string().max(200).optional(),
  limite: z.coerce.number().int().min(1).max(100).default(50),
});
export type CursorQuery = z.infer<typeof CursorQuery>;

export function paginada<T extends z.ZodTypeAny>(item: T) {
  return z.object({ itens: z.array(item), proximoCursor: z.string().nullable() });
}

export function lista<T extends z.ZodTypeAny>(item: T) {
  return z.object({ itens: z.array(item) });
}

/** Referência a um arquivo já enviado (`POST /arquivos`), validado por magic bytes. */
export const ArquivoRef = z.object({
  id: Uuid,
  nome: z.string(),
  tipo: z.string(),
  tamanho: z.number().int().min(0),
});
export type ArquivoRef = z.infer<typeof ArquivoRef>;

/**
 * Corpo de PATCH a partir do de criação, sem os `.default()`: no Zod 4, `.partial()` sozinho
 * preenche o padrão do campo ausente e sobrescreveria o valor gravado.
 */
export function semPadroes<T extends z.ZodObject>(schema: T): T {
  const shape = Object.fromEntries(
    Object.entries(schema.shape).map(([campo, tipo]) => [
      campo,
      tipo instanceof z.ZodDefault ? tipo.unwrap() : tipo,
    ]),
  );
  return schema.extend(shape) as unknown as T;
}

/** Valor auditável (antes/depois) de um registro. */
export const Json = z.record(z.string(), z.unknown());
