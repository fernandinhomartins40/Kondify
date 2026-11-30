/**
 * Rotas do módulo condominio (Onda 2). Devolva elementos <Route> com caminhos RELATIVOS à área
 * (ex.: 'unidades' dentro de /gestao). O agregador (modulos/index.tsx) os põe antes do '*'.
 */
import type { ReactNode } from 'react';
import { Route } from 'react-router-dom';
import type { IdArea } from '../app/areas';
import { Auditoria } from '../gestao/auditoria/Auditoria';
import { Configuracoes } from '../gestao/configuracoes/Configuracoes';
import { Economia } from '../gestao/economia/Economia';
import { Importacao } from '../gestao/importacao/Importacao';
import { Membros } from '../gestao/membros/Membros';
import { Painel } from '../gestao/painel/Painel';
import { Transicao } from '../gestao/transicao/Transicao';
import { Unidades } from '../gestao/unidades/Unidades';

export function rotasCondominio(area: IdArea): ReactNode {
  if (area !== 'gestao') return null;
  return (
    <>
      <Route index element={<Painel />} />
      <Route path="unidades" element={<Unidades />} />
      <Route path="importacao" element={<Importacao />} />
      <Route path="membros" element={<Membros />} />
      <Route path="configuracoes" element={<Configuracoes />} />
      <Route path="transicao" element={<Transicao />} />
      <Route path="economia" element={<Economia />} />
      <Route path="auditoria" element={<Auditoria />} />
    </>
  );
}
