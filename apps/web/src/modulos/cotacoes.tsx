/** Rotas do módulo de cotações (A10, PRD §10.8), relativas à área. */
import type { ReactNode } from 'react';
import { Route } from 'react-router-dom';
import type { IdArea } from '../app/areas';
import { CotacaoDetalhe, Cotacoes } from '../gestao/cotacoes/Cotacoes';

export function rotasCotacoes(area: IdArea): ReactNode {
  if (area !== 'gestao') return null;
  return (
    <>
      <Route path="cotacoes" element={<Cotacoes />} />
      <Route path="cotacoes/:id" element={<CotacaoDetalhe />} />
    </>
  );
}
