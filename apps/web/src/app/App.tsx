import { QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { BrowserRouter } from 'react-router-dom';
import { criarQueryClient } from '../api/consultas';
import { ProvedorToast } from '../ui';
import { ProvedorReautenticacao } from './Reautenticacao';
import { Redirecionador } from './Redirecionador';
import { Rotas } from './rotas';

export function App() {
  const [cliente] = useState(criarQueryClient);
  return (
    <QueryClientProvider client={cliente}>
      <ProvedorToast>
        <ProvedorReautenticacao>
          <BrowserRouter useTransitions={false}>
            <Redirecionador />
            <Rotas />
          </BrowserRouter>
        </ProvedorReautenticacao>
      </ProvedorToast>
    </QueryClientProvider>
  );
}
