/** Rota dos bancos em /gestao/bancos (A7, PRD §5.2). */
import type { ReactNode } from 'react';
import { Route } from 'react-router-dom';
import type { IdArea } from '../app/areas';
import { Bancos } from '../gestao/bancos/Bancos';

export function rotasBancos(area: IdArea): ReactNode {
  return area === 'gestao' ? <Route path="bancos" element={<Bancos />} /> : null;
}
