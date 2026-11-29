/** Utilidades comuns aos adaptadores de API. */
import type { z } from 'zod';
import { compararConstante, cabecalho, sha256Hex } from './util/seguranca.js';
import {
  ErroBancario,
  type AmbienteBancario,
  type Cabecalhos,
  type Credenciais,
  type DescricaoCampoCredencial,
  type Resultado,
} from './tipos.js';

/** Nome do parâmetro da URL de webhook que carrega o token gerado pelo Kondify. */
export const PARAMETRO_TOKEN_WEBHOOK = 'token';
/** Campo de credencial com o token de webhook (gerado pelo Kondify na conexão, D24). */
export const CAMPO_TOKEN_WEBHOOK: DescricaoCampoCredencial = {
  nome: 'tokenWebhook',
  rotulo: 'Token do webhook (gerado pelo Kondify)',
  segredo: true,
  obrigatorio: false,
};

/** Lê e confere os campos obrigatórios. Mensagem cita só o nome do campo, nunca o valor. */
export function exigirCampos<const K extends string>(
  cred: Credenciais,
  nomes: readonly K[],
): Record<K, string> {
  const saida = {} as Record<K, string>;
  for (const nome of nomes) {
    const v = cred.campos[nome];
    if (typeof v !== 'string' || v.trim() === '') {
      throw new ErroBancario('credenciais_invalidas', `Credencial incompleta: preencha "${nome}".`);
    }
    saida[nome] = v.trim();
  }
  return saida;
}

export function ambiente(cred: Credenciais): AmbienteBancario {
  return cred.ambiente ?? 'producao';
}

export function exigirCertificado(cred: Credenciais): NonNullable<Credenciais['certificado']> {
  if (!cred.certificado) {
    throw new ErroBancario(
      'credenciais_invalidas',
      'Este banco exige o certificado digital (mTLS).',
    );
  }
  return cred.certificado;
}

/** Valida a resposta de um provedor com Zod; falha vira erro neutro (sem eco da resposta). */
export function lerResposta<T>(schema: z.ZodType<T>, dados: unknown): T {
  const r = schema.safeParse(dados);
  if (!r.success) {
    throw new ErroBancario(
      'resposta_invalida',
      'O banco devolveu uma resposta fora do formato esperado.',
    );
  }
  return r.data;
}

/**
 * Webhook de provedor que não assina o corpo: aceita só se o token da URL (ou do cabeçalho
 * `x-kondify-token`) conferir com o guardado na conexão, em tempo constante.
 */
export function validarTokenWebhook(
  headers: Cabecalhos,
  cred: Credenciais,
  consulta?: Readonly<Record<string, string | undefined>>,
): boolean {
  const esperado = cred.campos[CAMPO_TOKEN_WEBHOOK.nome];
  if (typeof esperado !== 'string' || esperado.length < 32) return false;
  const recebido = consulta?.[PARAMETRO_TOKEN_WEBHOOK] ?? cabecalho(headers, 'x-kondify-token');
  if (typeof recebido !== 'string') return false;
  return compararConstante(recebido, esperado);
}

/** Converte exceção em Resultado (testarConexao/cancelar/alterar). */
export async function comoResultado(fn: () => Promise<string | undefined>): Promise<Resultado> {
  try {
    const mensagem = await fn();
    return mensagem === undefined ? { ok: true } : { ok: true, mensagem };
  } catch (e) {
    if (e instanceof ErroBancario) return { ok: false, erro: e.message, codigo: e.codigo };
    return { ok: false, erro: 'Falha inesperada na integração bancária.', codigo: 'interno' };
  }
}

/** Id de evento determinístico quando o provedor não manda um. */
export function idEventoDerivado(...partes: readonly (string | number | undefined)[]): string {
  return sha256Hex(partes.map((p) => String(p ?? '')).join('|'));
}

/** Corpo JSON de webhook; corpo ilegível vira ErroBancario (entrada_invalida). */
export function lerJsonWebhook(texto: string): unknown {
  try {
    return JSON.parse(texto);
  } catch {
    throw new ErroBancario('entrada_invalida', 'Corpo do webhook ilegível.');
  }
}
