/**
 * Rotas do módulo assembleias (Onda 2). Devolva elementos <Route> com caminhos RELATIVOS à área
 * (ex.: 'unidades' dentro de /gestao). O agregador (modulos/index.tsx) os põe antes do '*'.
 */
import type { ReactNode } from 'react';
import { Route } from 'react-router-dom';
import type { IdArea } from '../app/areas';
import { Assembleia } from '../gestao/assembleias/Assembleia';
import { EditarAssembleia, NovaAssembleia } from '../gestao/assembleias/Edital';
import { Assembleias } from '../gestao/assembleias/Lista';

export function rotasAssembleias(area: IdArea): ReactNode {
  if (area !== 'gestao') return null;
  return (
    <>
      <Route path="assembleias" element={<Assembleias />} />
      <Route path="assembleias/nova" element={<NovaAssembleia />} />
      <Route path="assembleias/:id" element={<Assembleia />} />
      <Route path="assembleias/:id/editar" element={<EditarAssembleia />} />
    </>
  );
}
