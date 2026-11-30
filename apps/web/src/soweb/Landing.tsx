import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AvisoOffline } from '../offline/AvisoOffline';
import { CalculadoraEconomia } from './landing/CalculadoraEconomia';
import { DemonstracaoProduto } from './landing/DemonstracaoProduto';
import { IconeLanding } from './landing/IconeLanding';
import logo from './assets/logo.svg';
import simbolo from './assets/simbolo.svg';
import moradores from './assets/moradores-1536.webp';
import moradoresMenor from './assets/moradores-768.webp';
import moradora from './assets/moradora-1200.webp';
import moradoraMenor from './assets/moradora-640.webp';
import condominio from './assets/condominio-960.webp';
import s from './Landing.module.css';

/** Proposta do PRD §18 e título visual aprovado pelo dono. */
export const TEXTOS = {
  titulo: 'Seu condomínio. Nas suas mãos.',
  landing:
    'Seu condomínio sem administradora. Gestão completa, transparência em tempo real e economia de verdade.',
  transparencia: 'Cada centavo do condomínio, em tempo real.',
  conector: 'Conecte a conta que o condomínio já tem. Você não precisa abrir conta nova.',
} as const;

const ETAPAS = [
  ['Importe seus dados', 'Traga as unidades e as informações da gestão anterior.'],
  ['Conecte seu banco', 'Organize as cobranças na conta do próprio condomínio.'],
  ['Convide seu condomínio', 'Síndico, conselho e moradores no mesmo sistema.'],
] as const;

const emailConfigurado = String(import.meta.env.VITE_SUPORTE_EMAIL ?? '').trim();
const emailContato = /^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(emailConfigurado)
  ? emailConfigurado
  : null;

function Logo() {
  return (
    <Link to="/" aria-label="Kondify, página inicial" className={s.logo}>
      <img src={logo} alt="" width={1257} height={320} />
    </Link>
  );
}

export function Landing() {
  const [menuAberto, setMenuAberto] = useState(false);
  const botaoMenu = useRef<HTMLButtonElement>(null);
  const fecharMenu = () => setMenuAberto(false);
  return (
    <div className={s.pagina}>
      <a className={s.pular} href="#conteudo">
        Pular para o conteúdo
      </a>
      <AvisoOffline />
      <header
        className={s.cabecalho}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && menuAberto) {
            fecharMenu();
            botaoMenu.current?.focus();
          }
        }}
      >
        <div className={s.barra}>
          <Logo />
          <nav className={s.navegacao} aria-label="Navegação principal">
            <a href="#solucao">A solução</a>
            <a href="#como-funciona">Como funciona</a>
          </nav>
          <div className={s.acoesCabecalho}>
            <Link to="/entrar" className={s.entrar}>
              Entrar
            </Link>
            <a className={`${s.botao} ${s.botaoCabecalho}`} href="#solucao">
              Conhecer o Kondify
            </a>
            <button
              ref={botaoMenu}
              className={s.botaoMenu}
              type="button"
              aria-expanded={menuAberto}
              aria-controls="menu-landing"
              aria-label={menuAberto ? 'Fechar menu' : 'Abrir menu'}
              onClick={() => setMenuAberto((v) => !v)}
            >
              <IconeLanding nome={menuAberto ? 'fechar' : 'menu'} />
            </button>
          </div>
        </div>
        <nav
          id="menu-landing"
          className={s.menuMobile}
          hidden={!menuAberto}
          aria-label="Navegação mobile"
        >
          <a href="#solucao" onClick={fecharMenu}>
            A solução
          </a>
          <a href="#como-funciona" onClick={fecharMenu}>
            Como funciona
          </a>
          <a href="#economia" onClick={fecharMenu}>
            Simular economia
          </a>
          <a href="#duvidas" onClick={fecharMenu}>
            Tire suas dúvidas
          </a>
          <Link to="/novo-condominio" onClick={fecharMenu}>
            Começar a autogestão
          </Link>
        </nav>
      </header>
      <main id="conteudo" tabIndex={-1}>
        <section className={`${s.container} ${s.heroi}`} aria-labelledby="titulo-landing">
          <div className={s.textoHeroi}>
            <h1 id="titulo-landing">
              <span>Seu condomínio.</span> <span>Nas suas mãos.</span>
            </h1>
            <span className={s.traco} aria-hidden="true" />
            <p className={s.descricaoHeroi}>
              Autogestão completa para síndicos, conselhos e moradores.
            </p>
            <a href="#solucao" className={s.botao}>
              Conhecer o Kondify
            </a>
            <p className={s.notaHeroi}>Financeiro, comunidade e decisões em um só lugar.</p>
          </div>
          <div className={s.midiaHeroi}>
            <img
              className={s.fotoHeroi}
              src={moradores}
              srcSet={`${moradoresMenor} 768w, ${moradores} 1536w`}
              sizes="(max-width: 700px) calc(100vw - 40px), (max-width: 1200px) 52vw, 650px"
              width={1536}
              height={1024}
              loading="eager"
              alt="Moradores conversando no jardim de um condomínio, entre edifícios e vegetação."
            />
            <div className={s.detalheContas}>
              <span className={s.check}>
                <IconeLanding nome="check" />
              </span>
              <span>
                Prestação de contas
                <br />
                organizada
              </span>
            </div>
          </div>
        </section>
        <section
          id="solucao"
          className={`${s.container} ${s.solucao}`}
          aria-labelledby="titulo-solucao"
        >
          <div className={s.cabecalhoSecao}>
            <p className={s.sobretitulo}>Clareza para decidir</p>
            <h2 id="titulo-solucao">
              Cada conta no lugar.
              <br />
              Cada decisão mais clara.
            </h2>
            <p>Cobranças, despesas e prestação de contas conectadas.</p>
          </div>
          <DemonstracaoProduto />
          <p className={s.legendaProduto}>{TEXTOS.transparencia}</p>
        </section>
        <section className={`${s.container} ${s.morador}`} aria-labelledby="titulo-morador">
          <div className={s.midiaMorador}>
            <img
              src={moradora}
              srcSet={`${moradoraMenor} 640w, ${moradora} 1200w`}
              sizes="(max-width: 700px) calc(100vw - 40px), (max-width: 1200px) 48vw, 560px"
              width={1200}
              height={800}
              loading="lazy"
              decoding="async"
              alt="Moradora usando o celular tranquilamente na varanda do apartamento."
            />
            <div className={s.detalheReserva}>
              <IconeLanding nome="calendario" />
              <span>Reserva de espaço</span>
            </div>
          </div>
          <div className={s.textoMorador}>
            <h2 id="titulo-morador">
              Mais simples
              <br />
              para quem mora.
            </h2>
            <ul className={s.beneficios}>
              <li>
                <IconeLanding nome="pix" />
                <span>Pague por Pix ou boleto.</span>
              </li>
              <li>
                <IconeLanding nome="calendario" />
                <span>Reserve espaços e receba avisos.</span>
              </li>
              <li>
                <IconeLanding nome="comunidade" />
                <span>Participe das assembleias pelo celular.</span>
              </li>
            </ul>
          </div>
        </section>
        <section className={`${s.container} ${s.banco}`} aria-labelledby="titulo-banco">
          <div>
            <h2 id="titulo-banco">
              A conta é do condomínio.
              <br />O controle também.
            </h2>
            <span className={s.traco} aria-hidden="true" />
            <p>{TEXTOS.conector}</p>
            <p className={s.notaBanco}>
              O dinheiro continua na conta do condomínio, no CNPJ de vocês.
            </p>
          </div>
          <img
            src={simbolo}
            className={s.simboloBanco}
            alt=""
            width={309}
            height={294}
            loading="lazy"
          />
        </section>
        <section
          id="como-funciona"
          className={`${s.container} ${s.transicao}`}
          aria-labelledby="titulo-transicao"
        >
          <h2 id="titulo-transicao">Mudar pode ser simples.</h2>
          <p>Uma transição organizada para a autogestão.</p>
          <ol className={s.etapas}>
            {ETAPAS.map(([titulo, texto], i) => (
              <li key={titulo}>
                <span className={s.numero} aria-hidden="true">
                  0{i + 1}
                </span>
                <div>
                  <h3>{titulo}</h3>
                  <p>{texto}</p>
                </div>
              </li>
            ))}
          </ol>
          <CalculadoraEconomia />
        </section>
        <section
          id="duvidas"
          className={`${s.container} ${s.duvidas}`}
          aria-labelledby="titulo-duvidas"
        >
          <h2 id="titulo-duvidas" className={s.tituloDuvidas}>
            Antes de começar
          </h2>
          <details>
            <summary>
              Preciso trocar de banco?
              <span aria-hidden="true" />
            </summary>
            <p>{TEXTOS.conector} A disponibilidade depende do banco e da forma de conexão.</p>
          </details>
          <details>
            <summary>
              Como funciona a migração?
              <span aria-hidden="true" />
            </summary>
            <p>
              Cadastre as unidades ou importe a planilha da gestão anterior. Depois, configure a
              conta bancária e convide o conselho e os moradores para o Kondify.
            </p>
          </details>
          <details id="planos">
            <summary>
              Como é calculada a assinatura?
              <span aria-hidden="true" />
            </summary>
            <p>
              A assinatura tem um valor base mais um valor por unidade ativa. Os valores do seu
              condomínio são definidos no plano.{' '}
              <Link to="/precos">Consultar informações sobre planos.</Link>
            </p>
          </details>
          <details>
            <summary>
              O que os moradores podem acessar?
              <span aria-hidden="true" />
            </summary>
            <p>
              Cada morador acessa as próprias cobranças e os recursos da comunidade. A prestação de
              contas dá visibilidade às finanças do condomínio, preservando os dados pessoais e as
              dívidas de outras unidades.
            </p>
          </details>
        </section>
        <section className={`${s.container} ${s.convite}`} aria-labelledby="titulo-convite">
          <div className={s.textoConvite}>
            <h2 id="titulo-convite">
              Uma nova forma de cuidar
              <br />
              do que é de todos.
            </h2>
            <Link className={s.botao} to="/novo-condominio">
              Começar com o Kondify
            </Link>
          </div>
          <img src={condominio} alt="" width={960} height={540} loading="lazy" decoding="async" />
        </section>
      </main>
      <footer className={`${s.container} ${s.rodape}`}>
        <div className={s.assinatura}>
          <Logo />
          <span>Autogestão condominial.</span>
        </div>
        <nav aria-label="Links do rodapé">
          <a href="#planos">Planos</a>
          {emailContato ? (
            <a href={`mailto:${emailContato}`}>Contato</a>
          ) : (
            <a href="#duvidas">Dúvidas</a>
          )}
          <Link to="/privacidade">Privacidade</Link>
          <Link to="/termos">Termos</Link>
        </nav>
        <span className={s.dominio}>www.kondify.com.br</span>
      </footer>
    </div>
  );
}
