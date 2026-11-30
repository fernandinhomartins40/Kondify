/**
 * Rotas do módulo comunidade (A9, PRD §5.2), relativas à área. As telas de /m e /portaria são da
 * A12, no módulo delas.
 */
import type { ReactNode } from 'react';
import { Route } from 'react-router-dom';
import type { IdArea } from '../app/areas';
import { Comunicados } from '../gestao/comunicados/Comunicados';
import { Contratos } from '../gestao/contratos/Contratos';
import { Documentos } from '../gestao/documentos/Documentos';
import { Manutencao } from '../gestao/manutencao/Manutencao';
import { Multas } from '../gestao/multas/Multas';
import { Ocorrencias } from '../gestao/ocorrencias/Ocorrencias';
import { Reservas } from '../gestao/reservas/Reservas';

export function rotasComunidade(area: IdArea): ReactNode {
  if (area !== 'gestao') return null;
  return (
    <>
      <Route path="comunicados" element={<Comunicados />} />
      <Route path="reservas" element={<Reservas />} />
      <Route path="ocorrencias" element={<Ocorrencias />} />
      <Route path="documentos" element={<Documentos />} />
      <Route path="multas" element={<Multas />} />
      <Route path="manutencao" element={<Manutencao />} />
      <Route path="contratos" element={<Contratos />} />
    </>
  );
}
