/** Páginas mínimas da Onda 0. As telas do PRD §5 chegam nas tarefas A4 a A12. */
import { Link } from 'react-router-dom';
import { formatarReais } from '@kondify/shared';

export const TEXTOS = {
  landing:
    'Seu condomínio sem administradora. Gestão completa, transparência em tempo real e economia de verdade.',
  transparencia: 'Cada centavo do condomínio, em tempo real.',
  conector: 'Conecte a conta que o condomínio já tem. Você não precisa abrir conta nova.',
} as const;

function Marca() {
  return (
    <div className="marca">
      <img src="/icons/icon-192.png" alt="" />
      <span>Kondify</span>
    </div>
  );
}

export function Landing() {
  return (
    <main className="pagina">
      <Marca />
      <section className="heroi">
        <h1>{TEXTOS.landing}</h1>
        <p>
          Rateio, cobrança pelo Pix, prestação de contas, assembleia online e comunicação com os
          moradores, num só lugar. Exemplo: uma administradora de {formatarReais(1_000_000)} por mês
          vira economia para o condomínio.
        </p>
        <Link className="botao" to="/entrar">
          Entrar
        </Link>
      </section>
      <section className="cartoes" aria-label="Recursos">
        <article className="cartao">
          <h2>Transparência</h2>
          <p>{TEXTOS.transparencia}</p>
        </article>
        <article className="cartao">
          <h2>Conector bancário</h2>
          <p>{TEXTOS.conector}</p>
        </article>
        <article className="cartao">
          <h2>Assembleia digital</h2>
          <p>Voto por fração ideal, ata e assinatura eletrônica pelo celular.</p>
        </article>
      </section>
    </main>
  );
}

export function Entrar() {
  return (
    <main className="pagina">
      <Marca />
      <h1>Entrar</h1>
      <p>O login chega na próxima etapa da implementação.</p>
    </main>
  );
}

export function NaoEncontrada() {
  return (
    <main className="pagina">
      <Marca />
      <h1>Página não encontrada</h1>
      <Link to="/">Voltar ao início</Link>
    </main>
  );
}
