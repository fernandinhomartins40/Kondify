/** Rotas do financeiro em /gestao/financeiro (A6, PRD §5.2). As telas /m/* são da A12. */
import type { ReactNode } from 'react';
import { Route } from 'react-router-dom';
import type { IdArea } from '../app/areas';
import { Cobrancas } from '../gestao/financeiro/Cobrancas';
import { Conciliacao } from '../gestao/financeiro/Conciliacao';
import { Consumo } from '../gestao/financeiro/Consumo';
import { ContasPagar } from '../gestao/financeiro/ContasPagar';
import { Fechamento } from '../gestao/financeiro/Fechamento';
import { Garantidora } from '../gestao/financeiro/Garantidora';
import { Inadimplencia } from '../gestao/financeiro/Inadimplencia';
import { InicioFinanceiro } from '../gestao/financeiro/Inicio';
import { Lancamentos } from '../gestao/financeiro/Lancamentos';
import { OrcamentoAnual, PlanoDeContas, Rateios } from '../gestao/financeiro/Planejamento';
import { Prestacoes } from '../gestao/financeiro/Prestacoes';

export function rotasFinanceiro(area: IdArea): ReactNode {
  if (area !== 'gestao') return null;
  return (
    <Route path="financeiro">
      <Route index element={<InicioFinanceiro />} />
      <Route path="cobrancas" element={<Cobrancas />} />
      <Route path="rateios" element={<Rateios />} />
      {/* A chave limpa os filtros ao trocar de receitas para despesas. */}
      <Route path="receitas" element={<Lancamentos key="receita" tipo="receita" />} />
      <Route path="despesas" element={<Lancamentos key="despesa" tipo="despesa" />} />
      <Route path="contas-a-pagar" element={<ContasPagar />} />
      <Route path="inadimplencia" element={<Inadimplencia />} />
      <Route path="conciliacao" element={<Conciliacao />} />
      <Route path="fechamento" element={<Fechamento />} />
      <Route path="prestacao-de-contas" element={<Prestacoes />} />
      <Route path="orcamento" element={<OrcamentoAnual />} />
      <Route path="plano-de-contas" element={<PlanoDeContas />} />
      <Route path="consumo" element={<Consumo />} />
      <Route path="garantidora" element={<Garantidora />} />
    </Route>
  );
}
