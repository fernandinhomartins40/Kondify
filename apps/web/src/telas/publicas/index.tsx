/** Páginas públicas e de passagem (privacidade, termos, verificação, 404, sem condomínio). */
import { useId, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { chamar, mensagemDeErro } from '../../api/cliente';
import { useMe } from '../../api/consultas';
import { useCondominioArmazenado } from '../../api/estado';
import type { RespostaDe } from '../../api/tipos';
import { rotaInicial } from '../../app/areas';
import { Marca } from '../../app/Marca';
import { formatarDataHora } from '../../gestao/painel/comum';
import { AvisoOffline } from '../../offline/AvisoOffline';
import { LinkNovoCondominio } from '../../soweb/destinos';
import { sair } from '../../app/sair';
import { Aviso, Botao, Carregando, ErroTela, Tabela } from '../../ui';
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

/** /verificar/:codigo: documento assinado, sem login (PRD §5.1). Quem decide se vale é a API. */
export function Verificar() {
  const { codigo: digitado = '' } = useParams();
  const codigo = digitado.toUpperCase();
  const consulta = useQuery({
    queryKey: ['verificar', codigo],
    queryFn: ({ signal }) => chamar('verificar', { params: { codigo }, signal }),
    staleTime: 0,
  });
  return (
    <PaginaPublica>
      <h1>Verificar documento</h1>
      <p>
        Código: <span className={s.codigo}>{codigo}</span>
      </p>
      {consulta.error ? (
        <ErroTela
          mensagem={mensagemDeErro(consulta.error)}
          onTentar={() => void consulta.refetch()}
        />
      ) : consulta.data ? (
        <Verificacao v={consulta.data} />
      ) : (
        <Carregando />
      )}
    </PaginaPublica>
  );
}

const METODOS: Record<string, string> = {
  codigo_email: 'Código de uso único por e-mail',
  codigo_whatsapp: 'Código de uso único por WhatsApp',
};

function Verificacao({ v }: { v: RespostaDe<'verificar'> }) {
  return (
    <>
      {v.valido ? (
        <Aviso tipo="sucesso" titulo="Documento válido">
          <p>Todos assinaram, e o documento guardado não foi alterado.</p>
        </Aviso>
      ) : (
        <Aviso tipo="erro" titulo="Documento não validado">
          <p>Faltam assinaturas, ou o documento foi alterado ou substituído. Não o aceite.</p>
        </Aviso>
      )}
      <h2>{v.titulo}</h2>
      <p>{v.condominio}</p>
      <p>
        SHA-256 do PDF assinado: <span className={s.codigo}>{v.hashSha256}</span>
      </p>
      <Tabela
        legenda="Assinaturas"
        linhas={v.signatarios}
        chaveLinha={(x) => `${x.nome} ${x.assinadoEm}`}
        colunas={[
          { chave: 'nome', titulo: 'Nome' },
          { chave: 'cpf', titulo: 'CPF', render: (x) => x.cpfMascarado ?? 'Não informado' },
          { chave: 'em', titulo: 'Assinado em', render: (x) => formatarDataHora(x.assinadoEm) },
          { chave: 'metodo', titulo: 'Método', render: (x) => METODOS[x.metodo] ?? x.metodo },
        ]}
      />
      {v.valido ? <CompararPdf hash={v.hashSha256} /> : null}
    </>
  );
}

/** O PDF é comparado no aparelho e não é enviado. */
function CompararPdf({ hash }: { hash: string }) {
  const id = useId();
  const [igual, setIgual] = useState<boolean | null>(null);
  async function comparar(arquivo: File | undefined) {
    setIgual(null);
    if (!arquivo) return;
    const resumo = await crypto.subtle.digest('SHA-256', await arquivo.arrayBuffer());
    const hex = [...new Uint8Array(resumo)].map((b) => b.toString(16).padStart(2, '0')).join('');
    setIgual(hex === hash);
  }
  return (
    <>
      <h2>Compare com o PDF que você recebeu</h2>
      <p>
        Escolha o PDF assinado, sem o manifesto. Se você recebeu a versão com manifesto, use o
        arquivo &quot;documento-assinado.pdf&quot;, que vem anexado a ela. Ele não sai do seu
        aparelho.
      </p>
      <label htmlFor={id}>PDF para comparar</label>{' '}
      <input
        id={id}
        type="file"
        accept=".pdf"
        onChange={(e) => void comparar(e.target.files?.[0])}
      />
      {igual === null ? null : igual ? (
        <Aviso tipo="sucesso">
          <p>Este PDF é igual ao documento assinado.</p>
        </Aviso>
      ) : (
        <Aviso tipo="erro">
          <p>Este PDF é diferente do documento assinado. Não o aceite.</p>
        </Aviso>
      )}
    </>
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
