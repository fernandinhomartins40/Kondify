/** Agregador das rotas dos módulos da Onda 2 (cada módulo só edita o próprio arquivo). */
import { Fragment, type ReactNode } from 'react';
import type { IdArea } from '../app/areas';
import { rotasAssembleias } from './assembleias';
import { rotasBancos } from './bancos';
import { rotasComunidade } from './comunidade';
import { rotasCondominio } from './condominio';
import { rotasCotacoes } from './cotacoes';
import { rotasFinanceiro } from './financeiro';
import { rotasMorador } from './morador';
import { rotasPortaria } from './portaria';
import { rotasPrestador } from './prestador';

const MODULOS = [
  rotasCondominio,
  rotasFinanceiro,
  rotasBancos,
  rotasAssembleias,
  rotasComunidade,
  rotasCotacoes,
  rotasMorador,
  rotasPortaria,
  rotasPrestador,
];

export function rotasDosModulos(area: IdArea): ReactNode {
  return MODULOS.map((f, i) => <Fragment key={i}>{f(area)}</Fragment>);
}
