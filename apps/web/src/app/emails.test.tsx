/** Todo botão de e-mail leva a uma rota que existe na web (A13). */
import type { ReactElement } from 'react';
import { createRoutesFromElements, matchRoutes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { DESTINOS_AVISO, EXEMPLOS_EMAIL } from '@kondify/shared/emails';
import { Rotas } from './rotas';

const rotas = createRoutesFromElements(
  (Rotas() as ReactElement<{ children: never }>).props.children,
);

/** A rota casa sem cair num "*" (página não encontrada ou seção genérica da área). */
const existe = (caminho: string) => {
  const m = matchRoutes(rotas, caminho);
  return !!m && m.at(-1)!.route.path !== '*';
};

describe('destinos dos e-mails', () => {
  it.each(Object.keys(DESTINOS_AVISO))('%s existe', (caminho) => {
    expect(existe(caminho)).toBe(true);
  });

  it('os links dos modelos (recuperar, cadastro, convite, prestador) existem', () => {
    const caminhos = Object.values(EXEMPLOS_EMAIL).flatMap((e) =>
      [...e.montar().texto.matchAll(/https:\/\/www\.kondify\.com\.br(\/\S*)/g)].map((x) => x[1]!),
    );
    expect(caminhos.length).toBeGreaterThan(10);
    for (const c of new Set(caminhos)) expect(existe(c), c).toBe(true);
    expect(existe('/m/nao-existe')).toBe(false);
  });
});
