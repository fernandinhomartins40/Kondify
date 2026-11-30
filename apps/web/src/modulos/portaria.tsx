/** Rotas da portaria (A12, PRD §5.4), relativas à área. */
import type { ReactNode } from 'react';
import { Route } from 'react-router-dom';
import type { IdArea } from '../app/areas';
import { PorCondominio } from '../m/comum';
import { Encomendas, Livro, Visitantes } from '../portaria/Portaria';

export function rotasPortaria(area: IdArea): ReactNode {
  if (area !== 'portaria') return null;
  return (
    <Route element={<PorCondominio />}>
      <Route index element={<Encomendas />} />
      <Route path="visitantes" element={<Visitantes />} />
      <Route path="livro" element={<Livro />} />
    </Route>
  );
}
