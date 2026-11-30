import { Route, Routes } from 'react-router-dom';
import { rotasSoWeb } from '../soweb/rotas';
import { Configurar2fa } from '../telas/conta/Configurar2fa';
import { Convite } from '../telas/conta/Convite';
import { Entrar } from '../telas/conta/Entrar';
import { Recuperar, RedefinirSenha } from '../telas/conta/Recuperar';
import {
  Inicio,
  NaoEncontrada,
  Privacidade,
  SemCondominio,
  Termos,
  Verificar,
} from '../telas/publicas';
import { AREA_GESTAO, AREA_MORADOR, AREA_PORTARIA, AREA_PRESTADOR, type Area } from './areas';
import { GuardaArea, GuardaLogin } from './Guarda';
import { LayoutArea } from './LayoutArea';
import { Secao } from './Secao';
import { rotasDosModulos } from '../modulos';

/** Área logada: guarda por papel + moldura; as tarefas da Onda 2 registram as rotas reais aqui. */
function rotasDaArea(area: Area) {
  return (
    <Route
      path={area.base}
      element={
        <GuardaArea area={area.id}>
          <LayoutArea area={area} />
        </GuardaArea>
      }
    >
      {rotasDosModulos(area.id)}
      {/* Depois dos módulos: a página inicial registrada por um deles vence esta. */}
      <Route index element={<Secao area={area} />} />
      <Route path="*" element={<Secao area={area} />} />
    </Route>
  );
}

/**
 * Rotas da PWA (PRD §5). Marketing, preços, cadastro de condomínio, assinatura e /super
 * vêm de `soweb/rotas` e não existem no build do app nativo.
 */
export function Rotas() {
  return (
    <Routes>
      {rotasSoWeb()}
      <Route path="/privacidade" element={<Privacidade />} />
      <Route path="/termos" element={<Termos />} />
      <Route path="/verificar/:codigo" element={<Verificar />} />

      <Route path="/entrar" element={<Entrar />} />
      <Route path="/recuperar" element={<Recuperar />} />
      <Route path="/recuperar/:token" element={<RedefinirSenha />} />
      <Route path="/convite/:token" element={<Convite />} />
      <Route
        path="/2fa/configurar"
        element={
          <GuardaLogin>
            <Configurar2fa />
          </GuardaLogin>
        }
      />
      <Route
        path="/inicio"
        element={
          <GuardaLogin>
            <Inicio />
          </GuardaLogin>
        }
      />
      <Route
        path="/sem-condominio"
        element={
          <GuardaLogin>
            <SemCondominio />
          </GuardaLogin>
        }
      />

      {rotasDaArea(AREA_GESTAO)}
      {rotasDaArea(AREA_MORADOR)}
      {rotasDaArea(AREA_PORTARIA)}
      {rotasDaArea(AREA_PRESTADOR)}

      <Route path="*" element={<NaoEncontrada />} />
    </Routes>
  );
}
