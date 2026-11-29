/** App nativo: sem marketing; a raiz vai para /entrar (PRD §5). */
import { Navigate, Route } from 'react-router-dom';

export function rotasSoWeb() {
  return <Route path="/" element={<Navigate to="/entrar" replace />} />;
}
