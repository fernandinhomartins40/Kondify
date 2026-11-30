/** Rotas da área do prestador (A10, PRD §5.5). O cadastro público fica em soweb/rotas. */
import type { ReactNode } from 'react';
import { Route } from 'react-router-dom';
import type { IdArea } from '../app/areas';
import { ContratosDoPrestador, CotacaoRecebida, CotacoesRecebidas } from '../prestador/Prestador';

export function rotasPrestador(area: IdArea): ReactNode {
  if (area !== 'p') return null;
  return (
    <>
      <Route index element={<CotacoesRecebidas />} />
      <Route path="cotacoes/:id" element={<CotacaoRecebida />} />
      <Route path="contratos" element={<ContratosDoPrestador />} />
    </>
  );
}
