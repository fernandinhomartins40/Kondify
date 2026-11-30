/** Configurações do condomínio: merge profundo das mudanças e validação do RESULTADO (PRD §16). */
import { ConfiguracoesCondominio, erroDeValidacao } from '@kondify/shared/api';
import { falha } from '../http/erros.js';

const PROIBIDAS = new Set(['__proto__', 'constructor', 'prototype']);

type Objeto = Record<string, unknown>;

const ehObjeto = (v: unknown): v is Objeto =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Objetos são mesclados; listas e valores são trocados. Só desce onde `base` também é objeto. */
export function mesclar(base: Objeto, mudancas: Objeto): Objeto {
  const saida: Objeto = { ...base };
  for (const [chave, valor] of Object.entries(mudancas)) {
    if (PROIBIDAS.has(chave)) throw falha('validacao', 'Configuração inválida.');
    const atual = Object.hasOwn(saida, chave) ? saida[chave] : undefined;
    saida[chave] = ehObjeto(atual) && ehObjeto(valor) ? mesclar(atual, valor) : valor;
  }
  return saida;
}

export function aplicarConfiguracoes(atual: unknown, mudancas: Objeto): ConfiguracoesCondominio {
  const r = ConfiguracoesCondominio.safeParse(
    mesclar(ConfiguracoesCondominio.parse(atual), mudancas),
  );
  if (r.success) return r.data;
  const e = erroDeValidacao(r.error);
  const campos = Object.entries(e.campos ?? {}).map(([c, m]) => [`configuracoes.${c}`, m]);
  throw falha('validacao', e.erro, Object.fromEntries(campos) as Record<string, string>);
}
