/**
 * Rotas que só existem no site (PWA): marketing, preços, cadastro de condomínio, assinatura
 * do SaaS e /super. No build do app nativo o vite troca este módulo por `rotas.app.tsx`.
 */
import { Route } from 'react-router-dom';
import { GuardaArea, GuardaLogin } from '../app/Guarda';
import { LayoutArea } from '../app/LayoutArea';
import { Secao } from '../app/Secao';
import { CadastroPrestador } from '../prestador/CadastroPrestador';
import { PaginaPublica } from '../telas/publicas';
import { Aviso } from '../ui';
import { Assinatura } from './Assinatura';
import { Cadastro, ConfirmarCadastro } from './Cadastro';
import { Landing } from './Landing';
import { NovoCondominio } from './NovoCondominio';
import {
  SuperAcessos,
  SuperAuditoria,
  SuperCondominio,
  SuperCondominios,
  SuperMetricas,
  SuperSaude,
  SuperSuporte,
} from './Super';

export const AREA_SUPER = {
  id: 'super',
  titulo: 'Superadmin',
  base: '/super',
  itens: [
    { para: '/super', rotulo: 'Condomínios e assinaturas' },
    { para: '/super/metricas', rotulo: 'Métricas de uso' },
    { para: '/super/saude', rotulo: 'Saúde do sistema' },
    { para: '/super/auditoria', rotulo: 'Auditoria' },
    { para: '/super/acessos-suporte', rotulo: 'Acessos de suporte' },
  ],
} as const;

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
        path="/super"
        element={
          <GuardaArea area="super">
            <LayoutArea area={AREA_SUPER} />
          </GuardaArea>
        }
      >
        <Route index element={<SuperCondominios />} />
        <Route path="condominios/:id" element={<SuperCondominio />} />
        <Route path="condominios/:id/suporte" element={<SuperSuporte />} />
        <Route path="metricas" element={<SuperMetricas />} />
        <Route path="saude" element={<SuperSaude />} />
        <Route path="auditoria" element={<SuperAuditoria />} />
        <Route path="acessos-suporte" element={<SuperAcessos />} />
        <Route path="*" element={<Secao area={AREA_SUPER} />} />
      </Route>
    </>
  );
}
