/**
 * Painel /super (A14), carregado sob demanda: nada disto pesa na landing nem existe no app.
 * Menu lateral no computador e gaveta no celular, com teclado (Esc fecha) e leitor de tela.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import {
  NavLink,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { useMe } from '../../api/consultas';
import { Marca } from '../../app/Marca';
import { sair } from '../../app/sair';
import { Botao, Icone } from '../../ui';
import { Admins } from './Admins';
import { Asaas } from './Asaas';
import { Assinaturas } from './Assinaturas';
import { Auditoria } from './Auditoria';
import { Cliente } from './Cliente';
import { Clientes, NovoCliente } from './Clientes';
import { Comunicacao } from './Comunicacao';
import { Jobs } from './Jobs';
import { Pagamento, Pagamentos } from './Pagamentos';
import { Planos } from './Planos';
import { Saude } from './Saude';
import { Suporte, VisitaSuporte } from './Suporte';
import { Usuarios } from './Usuarios';
import { VisaoGeral } from './VisaoGeral';
import s from './Super.module.css';

export const MENU_SUPER = [
  { para: '/super', rotulo: 'Visão geral' },
  { para: '/super/clientes', rotulo: 'Clientes' },
  { para: '/super/assinaturas', rotulo: 'Assinaturas' },
  { para: '/super/pagamentos', rotulo: 'Pagamentos' },
  { para: '/super/usuarios', rotulo: 'Usuários' },
  { para: '/super/planos', rotulo: 'Planos e preços' },
  { para: '/super/comunicacao', rotulo: 'Comunicação' },
  { para: '/super/asaas', rotulo: 'Asaas' },
  { para: '/super/saude', rotulo: 'Saúde' },
  { para: '/super/jobs', rotulo: 'Jobs' },
  { para: '/super/suporte', rotulo: 'Suporte' },
  { para: '/super/auditoria', rotulo: 'Auditoria' },
  { para: '/super/administradores', rotulo: 'Administradores' },
] as const;

function Layout() {
  const me = useMe();
  const cliente = useQueryClient();
  const navegar = useNavigate();
  const local = useLocation();
  const [aberto, setAberto] = useState(false);
  const botao = useRef<HTMLButtonElement>(null);
  // Trocar de página fecha a gaveta.
  useEffect(() => setAberto(false), [local.pathname]);
  useEffect(() => {
    if (!aberto) return;
    const tecla = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setAberto(false);
      botao.current?.focus();
    };
    document.addEventListener('keydown', tecla);
    return () => document.removeEventListener('keydown', tecla);
  }, [aberto]);
  return (
    <div className={s.layout}>
      <a href="#conteudo" className={s.pular}>
        Pular para o conteúdo
      </a>
      <header className={s.topo}>
        <Botao
          ref={botao}
          variante="fantasma"
          tamanho="pequeno"
          className={s.botaoMenu}
          aria-expanded={aberto}
          aria-controls="menu-super"
          onClick={() => setAberto((a) => !a)}
        >
          Menu
        </Botao>
        <Marca para="/super" />
        <span className={s.titulo}>Painel da plataforma</span>
        <div className={s.usuario}>
          {me.data ? <span className={s.nome}>{me.data.nome}</span> : null}
          <Botao
            variante="fantasma"
            tamanho="pequeno"
            onClick={async () => {
              await sair(cliente, () => navegar('/entrar', { replace: true }));
            }}
          >
            <Icone nome="sair" tamanho={18} />
            Sair
          </Botao>
        </div>
      </header>
      <div className={s.corpo}>
        {aberto ? (
          <button
            type="button"
            className={s.fundoMenu}
            aria-label="Fechar o menu"
            onClick={() => setAberto(false)}
          />
        ) : null}
        <nav
          id="menu-super"
          className={`${s.menu} ${aberto ? s.menuAberto : ''}`}
          aria-label="Menu do painel da plataforma"
        >
          <ul>
            {MENU_SUPER.map((i) => (
              <li key={i.para}>
                <NavLink
                  to={i.para}
                  end={i.para === '/super'}
                  className={({ isActive }) => [s.link, isActive ? s.ativo : ''].join(' ')}
                >
                  {i.rotulo}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <main id="conteudo" className={s.conteudo} tabIndex={-1}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}

/** Rotas do painel (dentro de /super/*). */
export default function PainelSuper() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<VisaoGeral />} />
        <Route path="clientes" element={<Clientes />} />
        <Route path="clientes/novo" element={<NovoCliente />} />
        <Route path="clientes/:id" element={<Cliente />} />
        <Route path="clientes/:id/visita" element={<VisitaSuporte />} />
        <Route path="assinaturas" element={<Assinaturas />} />
        <Route path="pagamentos" element={<Pagamentos />} />
        <Route path="pagamentos/:id" element={<Pagamento />} />
        <Route path="usuarios" element={<Usuarios />} />
        <Route path="planos" element={<Planos />} />
        <Route path="comunicacao" element={<Comunicacao />} />
        <Route path="asaas" element={<Asaas />} />
        <Route path="saude" element={<Saude />} />
        <Route path="jobs" element={<Jobs />} />
        <Route path="suporte" element={<Suporte />} />
        <Route path="auditoria" element={<Auditoria />} />
        <Route path="administradores" element={<Admins />} />
        <Route path="*" element={<Navigate to="/super" replace />} />
      </Route>
    </Routes>
  );
}
