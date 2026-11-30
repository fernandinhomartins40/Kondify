/** Rotas da área do morador (A12, PRD §5.3), relativas à área. */
import type { ReactNode } from 'react';
import { Route } from 'react-router-dom';
import type { IdArea } from '../app/areas';
import { Cobranca, Cobrancas } from '../m/Cobrancas';
import { Inicio } from '../m/Inicio';
import { Transparencia } from '../m/Transparencia';
import { PorCondominio } from '../m/comum';

export function rotasMorador(area: IdArea): ReactNode {
  if (area !== 'm') return null;
  return (
    <Route element={<PorCondominio />}>
      <Route index element={<Inicio />} />
      <Route path="cobrancas" element={<Cobrancas />} />
      <Route path="cobrancas/:id" element={<Cobranca />} />
      <Route path="transparencia" element={<Transparencia />} />
    </Route>
  );
}
