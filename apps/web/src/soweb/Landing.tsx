import { formatarReais } from '@kondify/shared';
import { PaginaPublica } from '../telas/publicas';
import { BotaoLink, Cartao } from '../ui';
import s from './Landing.module.css';

/** Textos-chave do PRD §18. */
export const TEXTOS = {
  landing:
    'Seu condomínio sem administradora. Gestão completa, transparência em tempo real e economia de verdade.',
  transparencia: 'Cada centavo do condomínio, em tempo real.',
  conector: 'Conecte a conta que o condomínio já tem. Você não precisa abrir conta nova.',
} as const;

export function Landing() {
  return (
    <PaginaPublica>
      <section className={s.heroi}>
        <h1>{TEXTOS.landing}</h1>
        <p>
          Rateio, cobrança pelo Pix, prestação de contas, assembleia online e comunicação com os
          moradores, num só lugar. Exemplo: uma administradora de {formatarReais(1_000_000)} por mês
          vira economia para o condomínio.
        </p>
        <div className={s.acoes}>
          <BotaoLink to="/cadastro" variante="destaque">
            Criar conta
          </BotaoLink>
          <BotaoLink to="/entrar">Entrar</BotaoLink>
          <BotaoLink to="/precos" variante="secundario">
            Ver preços
          </BotaoLink>
        </div>
      </section>
      <div className={s.cartoes}>
        <Cartao titulo="Transparência">
          <p>{TEXTOS.transparencia}</p>
        </Cartao>
        <Cartao titulo="Conector bancário">
          <p>{TEXTOS.conector}</p>
        </Cartao>
        <Cartao titulo="Assembleia digital">
          <p>Voto por fração ideal, ata e assinatura eletrônica pelo celular.</p>
        </Cartao>
      </div>
    </PaginaPublica>
  );
}
