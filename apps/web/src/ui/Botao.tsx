import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import s from './Botao.module.css';

export type VarianteBotao = 'primario' | 'destaque' | 'secundario' | 'perigo' | 'fantasma';

interface Aparencia {
  variante?: VarianteBotao;
  tamanho?: 'normal' | 'pequeno';
  /** Ocupa a largura toda (formulários no celular). */
  bloco?: boolean;
}

export function classesBotao({ variante = 'primario', tamanho = 'normal', bloco }: Aparencia) {
  return [s.botao, s[variante], tamanho === 'pequeno' ? s.pequeno : '', bloco ? s.bloco : '']
    .filter(Boolean)
    .join(' ');
}

export interface BotaoProps extends ButtonHTMLAttributes<HTMLButtonElement>, Aparencia {
  /** Desabilita e anuncia "carregando" (aria-busy) enquanto a ação roda. */
  carregando?: boolean;
  children: ReactNode;
}

/** Botão acessível. Padrão `type="button"`: formulários pedem `type="submit"` explícito. */
export const Botao = forwardRef<HTMLButtonElement, BotaoProps>(function Botao(
  { variante, tamanho, bloco, carregando = false, disabled, children, className, type, ...resto },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type ?? 'button'}
      className={[classesBotao({ variante, tamanho, bloco }), className ?? ''].join(' ').trim()}
      disabled={disabled || carregando}
      aria-busy={carregando || undefined}
      {...resto}
    >
      {carregando ? <span className={s.giro} aria-hidden="true" /> : null}
      {children}
    </button>
  );
});

/** Link com a aparência de botão (navegação interna do React Router). */
export function BotaoLink({
  variante,
  tamanho,
  bloco,
  className,
  ...resto
}: LinkProps & Aparencia) {
  return (
    <Link
      className={[classesBotao({ variante, tamanho, bloco }), className ?? ''].join(' ').trim()}
      {...resto}
    />
  );
}
