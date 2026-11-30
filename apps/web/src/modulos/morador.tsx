/** Rotas da área do morador (A12, PRD §5.3), relativas à área. */
import type { ReactNode } from 'react';
import { Route } from 'react-router-dom';
import type { IdArea } from '../app/areas';
import { Inicio } from '../m/Inicio';
import { PorCondominio } from '../m/comum';

export function rotasMorador(area: IdArea): ReactNode {
  if (area !== 'm') return null;
  return (
    <Route element={<PorCondominio />}>
      <Route index element={<Inicio />} />
    </Route>
  );
}
