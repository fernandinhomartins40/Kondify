import type { ReactNode } from 'react';
import s from './Tabela.module.css';

export interface ColunaTabela<T> {
  chave: string;
  titulo: ReactNode;
  /** Conteúdo da célula; sem `render`, usa `linha[chave]` como texto. */
  render?: (linha: T) => ReactNode;
  alinhamento?: 'esquerda' | 'direita' | 'centro';
}

/**
 * Tabela semântica (caption, th com scope). No celular rola na horizontal dentro de uma
 * região focável, para quem navega pelo teclado.
 */
export function Tabela<T>({
  legenda,
  legendaOculta = false,
  colunas,
  linhas,
  chaveLinha,
  vazio = 'Nada por aqui ainda.',
}: {
  legenda: string;
  legendaOculta?: boolean;
  colunas: readonly ColunaTabela<T>[];
  linhas: readonly T[];
  chaveLinha: (linha: T) => string;
  vazio?: ReactNode;
}) {
  const classe = (a?: ColunaTabela<T>['alinhamento']) =>
    a === 'direita' ? s.direita : a === 'centro' ? s.centro : undefined;
  return (
    <div className={s.rolagem} role="region" aria-label={legenda} tabIndex={0}>
      <table className={s.tabela}>
        <caption className={legendaOculta ? 'sr-only' : undefined}>{legenda}</caption>
        <thead>
          <tr>
            {colunas.map((c) => (
              <th key={c.chave} scope="col" className={classe(c.alinhamento)}>
                {c.titulo}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {linhas.length === 0 ? (
            <tr>
              <td colSpan={colunas.length} className={s.vazio}>
                {vazio}
              </td>
            </tr>
          ) : (
            linhas.map((l) => (
              <tr key={chaveLinha(l)}>
                {colunas.map((c) => (
                  <td key={c.chave} className={classe(c.alinhamento)}>
                    {c.render ? c.render(l) : String((l as Record<string, unknown>)[c.chave] ?? '')}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
