import { useQueryClient } from '@tanstack/react-query';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useMe } from '../api/consultas';
import { useCondominioArmazenado } from '../api/estado';
import { AvisoOffline } from '../offline/AvisoOffline';
import { Botao, Icone } from '../ui';
import type { Area } from './areas';
import { AvisoAssinatura } from './AvisoAssinatura';
import { Marca } from './Marca';
import { SeletorCondominio } from './SeletorCondominio';
import { sair } from './sair';
import s from './LayoutArea.module.css';

/** Moldura das áreas logadas: topo (marca, área, seletor de condomínio, sair) e menu. */
export function LayoutArea({ area }: { area: Area }) {
  const me = useMe();
  const ativo = useCondominioArmazenado();
  const cliente = useQueryClient();
  const navegar = useNavigate();
  const porCondominio = area.id === 'gestao' || area.id === 'm' || area.id === 'portaria';
  return (
    <div className={s.layout}>
      <a href="#conteudo" className={s.pular}>
        Pular para o conteúdo
      </a>
      <AvisoOffline />
      <header className={s.topo}>
        <Marca para="/inicio" />
        <span className={s.area}>{area.titulo}</span>
        {me.data && porCondominio ? (
          <div className={s.seletor}>
            <SeletorCondominio me={me.data} ativo={ativo} />
          </div>
        ) : null}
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
        <nav className={s.menu} aria-label={`Menu da área ${area.titulo}`}>
          <ul>
            {area.itens.map((i) => (
              <li key={i.para}>
                <NavLink
                  to={i.para}
                  end={i.para === area.base}
                  className={({ isActive }) => [s.link, isActive ? s.ativo : ''].join(' ')}
                >
                  {i.rotulo}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <main id="conteudo" className={s.conteudo} tabIndex={-1}>
          {porCondominio ? <AvisoAssinatura /> : null}
          <Outlet />
        </main>
      </div>
    </div>
  );
}
