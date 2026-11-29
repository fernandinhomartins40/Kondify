import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Entrar, Landing, NaoEncontrada } from './paginas';

/** No app nativo não há marketing: a raiz vai para /entrar (PRD §5). */
export function Rotas() {
  return (
    <Routes>
      <Route path="/" element={__APP_NATIVO__ ? <Navigate to="/entrar" replace /> : <Landing />} />
      <Route path="/entrar" element={<Entrar />} />
      <Route path="*" element={<NaoEncontrada />} />
    </Routes>
  );
}

export function App() {
  const [cliente] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 30_000 } } }),
  );
  return (
    <QueryClientProvider client={cliente}>
      <BrowserRouter>
        <Rotas />
      </BrowserRouter>
    </QueryClientProvider>
  );
}
