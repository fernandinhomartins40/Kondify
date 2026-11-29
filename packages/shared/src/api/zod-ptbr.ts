/**
 * Mensagens padrão do Zod 4 em português (as mensagens próprias dos schemas têm prioridade).
 *
 *   instalarMensagensPtBr()   // global (API e PWA)
 *
 * No Zod 4 a ordem é: mensagem do schema > mapa por chamada > mapa global (`z.config`).
 * Devolver `undefined` cai na mensagem padrão do Zod.
 */
import { z } from 'zod';

const NOMES_TIPO: Record<string, string> = {
  string: 'texto',
  number: 'número',
  int: 'número inteiro',
  bigint: 'número inteiro',
  boolean: 'verdadeiro ou falso',
  object: 'objeto',
  array: 'lista',
  date: 'data',
  null: 'nulo',
  undefined: 'vazio',
};

const tipo = (t: string) => NOMES_TIPO[t] ?? t;

const FORMATOS: Record<string, string> = {
  email: 'E-mail inválido.',
  url: 'Link inválido.',
  uuid: 'Identificador inválido.',
  guid: 'Identificador inválido.',
  datetime: 'Data e hora inválidas.',
  date: 'Data inválida.',
  time: 'Horário inválido.',
};

type Issue = Parameters<z.core.$ZodErrorMap>[0];

export function mensagemPtBr(issue: Issue): string | undefined {
  switch (issue.code) {
    case 'invalid_type':
      if (issue.input === undefined) return 'Campo obrigatório.';
      return `Valor inválido: esperado ${tipo(issue.expected)}.`;
    case 'invalid_value':
      if (issue.values.length > 1)
        return `Opção inválida. Use: ${issue.values.map(String).join(', ')}.`;
      return 'Valor inválido.';
    case 'unrecognized_keys':
      return `Campo não reconhecido: ${issue.keys.join(', ')}.`;
    case 'invalid_format':
      return FORMATOS[issue.format] ?? 'Formato inválido.';
    case 'too_small':
      if (issue.origin === 'string') return `Use pelo menos ${String(issue.minimum)} caracteres.`;
      if (issue.origin === 'array' || issue.origin === 'set')
        return `Informe pelo menos ${String(issue.minimum)} item(ns).`;
      return `O valor mínimo é ${String(issue.minimum)}.`;
    case 'too_big':
      if (issue.origin === 'string') return `Use no máximo ${String(issue.maximum)} caracteres.`;
      if (issue.origin === 'array' || issue.origin === 'set')
        return `Informe no máximo ${String(issue.maximum)} item(ns).`;
      return `O valor máximo é ${String(issue.maximum)}.`;
    case 'not_multiple_of':
      return `O valor precisa ser múltiplo de ${String(issue.divisor)}.`;
    case 'invalid_union':
    case 'invalid_key':
    case 'invalid_element':
    case 'custom':
      return 'Valor inválido.';
    default:
      return undefined;
  }
}

/** Liga as mensagens em português como padrão global do Zod. */
export function instalarMensagensPtBr(): void {
  z.config({ customError: mensagemPtBr });
}
