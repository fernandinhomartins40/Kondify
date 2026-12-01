/**
 * Rotas que só existem no site (PWA): marketing, preços, cadastro de condomínio, assinatura
 * do SaaS e /super. No build do app nativo o vite troca este módulo por `rotas.app.tsx`.
 */
import { lazy, Suspense } from 'react';
import { Route } from 'react-router-dom';
import { GuardaArea, GuardaLogin } from '../app/Guarda';
import { CadastroPrestador } from '../prestador/CadastroPrestador';
import { PaginaPublica } from '../telas/publicas';
import { Aviso, Carregando } from '../ui';
import { Assinatura } from './Assinatura';
import { Cadastro, ConfirmarCadastro } from './Cadastro';
import { Landing } from './Landing';
import { NovoCondominio } from './NovoCondominio';

/** Painel /super (A14): carregado sob demanda, fora da landing e do app nativo. */
const PainelSuper = lazy(() => import('./super/Painel'));

function EmBreve({ titulo, texto }: { titulo: string; texto: string }) {
  return (
    <PaginaPublica>
      <h1>{titulo}</h1>
      <Aviso tipo="info">
        <p>{texto}</p>
      </Aviso>
    </PaginaPublica>
  );
}

export function rotasSoWeb() {
  return (
    <>
      <Route path="/" element={<Landing />} />
      <Route
        path="/precos"
        element={
          <EmBreve titulo="Preços" texto="A tabela de planos do Kondify será publicada aqui." />
        }
      />
      <Route path="/cadastro" element={<Cadastro />} />
      <Route path="/cadastro/:token" element={<ConfirmarCadastro />} />
      <Route path="/prestador/convite/:token" element={<CadastroPrestador />} />
      <Route
        path="/novo-condominio"
        element={
          <GuardaLogin>
            <NovoCondominio />
          </GuardaLogin>
        }
      />
      <Route
        path="/assinatura"
        element={
          <GuardaLogin>
            <Assinatura />
          </GuardaLogin>
        }
      />
      <Route
        path="/super/*"
        element={
          <GuardaArea area="super">
            <Suspense fallback={<Carregando />}>
              <PainelSuper />
            </Suspense>
          </GuardaArea>
        }
      />
    </>
  );
}
