/** Rotas da área do morador (A12, PRD §5.3), relativas à área. */
import type { ReactNode } from 'react';
import { Route } from 'react-router-dom';
import type { IdArea } from '../app/areas';
import { Assembleia, Assembleias } from '../m/Assembleias';
import { Assistente } from '../m/Assistente';
import { Perfil } from '../m/Perfil';
import { Cobranca, Cobrancas } from '../m/Cobrancas';
import { Inicio } from '../m/Inicio';
import { Comunicados, Documentos, Encomendas } from '../m/Leitura';
import { Multas, Ocorrencias } from '../m/Ocorrencias';
import { Reservas } from '../m/Reservas';
import { Unidade } from '../m/Unidade';
import { Visitantes } from '../m/Visitantes';
import { Transparencia } from '../m/Transparencia';
import { PorCondominio } from '../m/comum';

export function rotasMorador(area: IdArea): ReactNode {
  // Quem não é morador também precisa do perfil (preferências de aviso, push e 2FA).
  if (area === 'gestao' || area === 'portaria') return <Route path="perfil" element={<Perfil />} />;
  if (area !== 'm') return null;
  return (
    <Route element={<PorCondominio />}>
      <Route index element={<Inicio />} />
      <Route path="cobrancas" element={<Cobrancas />} />
      <Route path="cobrancas/:id" element={<Cobranca />} />
      <Route path="transparencia" element={<Transparencia />} />
      <Route path="comunicados" element={<Comunicados />} />
      <Route path="documentos" element={<Documentos />} />
      <Route path="encomendas" element={<Encomendas />} />
      <Route path="ocorrencias" element={<Ocorrencias />} />
      <Route path="multas" element={<Multas />} />
      <Route path="reservas" element={<Reservas />} />
      <Route path="visitantes" element={<Visitantes />} />
      <Route path="unidade" element={<Unidade />} />
      <Route path="assembleias" element={<Assembleias />} />
      <Route path="assembleias/:id" element={<Assembleia />} />
      <Route path="perfil" element={<Perfil />} />
      <Route path="assistente" element={<Assistente />} />
    </Route>
  );
}
