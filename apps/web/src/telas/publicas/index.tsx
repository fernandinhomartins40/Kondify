/** Páginas públicas e de passagem (privacidade, termos, verificação, 404, sem condomínio). */
import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { useMe } from '../../api/consultas';
import { useCondominioArmazenado } from '../../api/estado';
import { rotaInicial } from '../../app/areas';
import { Marca } from '../../app/Marca';
import { AvisoOffline } from '../../offline/AvisoOffline';
import { LinkNovoCondominio } from '../../soweb/destinos';
import { sair } from '../../app/sair';
import { Aviso, Botao, Carregando } from '../../ui';
import s from './Publicas.module.css';

export function PaginaPublica({ children }: { children: ReactNode }) {
  return (
    <>
      <AvisoOffline />
      <div className={s.pagina}>
        <header className={s.topo}>
          <Marca />
        </header>
        <main id="conteudo">{children}</main>
        <footer className={s.rodape}>
          <Link to="/privacidade">Privacidade</Link>
          <Link to="/termos">Termos de uso</Link>
        </footer>
      </div>
    </>
  );
}

export function ConteudoNaoEncontrado() {
  return (
    <>
      <h1>Página não encontrada</h1>
      <p>O endereço pode ter mudado ou não existir mais.</p>
      <Link to="/inicio">Voltar ao início</Link>
    </>
  );
}

export function NaoEncontrada() {
  return (
    <PaginaPublica>
      <ConteudoNaoEncontrado />
    </PaginaPublica>
  );
}

export function Privacidade() {
  return (
    <PaginaPublica>
      <h1>Política de privacidade</h1>
      <Aviso tipo="info">
        <p>O texto completo da política está em revisão jurídica e será publicado aqui.</p>
      </Aviso>
      <p>
        O Kondify trata os dados pessoais dos condôminos conforme a LGPD, só para a gestão do
        condomínio. Você pode exportar seus dados e excluir sua conta a qualquer momento pelo seu
        perfil. O dinheiro do condomínio nunca passa pelo Kondify: as cobranças são feitas na conta
        bancária do próprio condomínio.
      </p>
    </PaginaPublica>
  );
}

export function Termos() {
  return (
    <PaginaPublica>
      <h1>Termos de uso</h1>
      <Aviso tipo="info">
        <p>O texto completo dos termos está em revisão jurídica e será publicado aqui.</p>
      </Aviso>
    </PaginaPublica>
  );
}

/** /verificar/:codigo: o conteúdo (hash, signatários, datas) é da tarefa de assembleia (A8). */
export function Verificar() {
  const { codigo = '' } = useParams();
  return (
    <PaginaPublica>
      <h1>Verificar documento</h1>
      <p>
        Código: <span className={s.codigo}>{codigo}</span>
      </p>
      <Aviso tipo="info">
        <p>A verificação pública de documentos assinados chega nas próximas atualizações.</p>
      </Aviso>
    </PaginaPublica>
  );
}

/** /inicio: manda cada usuário para a casa do papel dele no condomínio ativo. */
export function Inicio() {
  const me = useMe();
  const ativo = useCondominioArmazenado();
  if (!me.data) return <Carregando telaCheia />;
  return <Navigate to={rotaInicial(me.data, ativo)} replace />;
}

export function SemCondominio() {
  const cliente = useQueryClient();
  const navegar = useNavigate();
  return (
    <PaginaPublica>
      <h1>Você ainda não participa de um condomínio</h1>
      <p>Peça ao síndico um convite por e-mail. O link do convite traz você direto para cá.</p>
      <LinkNovoCondominio />
      <p>
        <Botao
          variante="secundario"
          onClick={async () => {
            await sair(cliente, () => navegar('/entrar', { replace: true }));
          }}
        >
          Entrar com outra conta
        </Botao>
      </p>
    </PaginaPublica>
  );
}
