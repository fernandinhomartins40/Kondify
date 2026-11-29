import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { EVENTO_VOLTAR } from '../nativo/plataforma';
import { Icone } from './Icone';
import s from './Modal.module.css';

const FOCAVEIS =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface ModalProps {
  aberto: boolean;
  titulo: ReactNode;
  onFechar: () => void;
  descricao?: ReactNode;
  children?: ReactNode;
  rodape?: ReactNode;
  /** Esconde o ✕ e ignora Esc/clique fora (decisão obrigatória). */
  semFechar?: boolean;
}

/** Diálogo acessível: role="dialog", aria-modal, foco preso, Esc fecha e devolve o foco. */
export function Modal({
  aberto,
  titulo,
  onFechar,
  descricao,
  children,
  rodape,
  semFechar = false,
}: ModalProps) {
  const id = useId();
  const caixa = useRef<HTMLDivElement>(null);
  const fechar = useRef(onFechar);
  fechar.current = onFechar;

  useEffect(() => {
    if (!aberto) return;
    const anterior = document.activeElement as HTMLElement | null;
    const el = caixa.current;
    const primeiro =
      el?.querySelector<HTMLElement>('[data-autofoco]') ?? el?.querySelector<HTMLElement>(FOCAVEIS);
    (primeiro ?? el)?.focus();
    function aoTeclar(e: KeyboardEvent) {
      if (e.key === 'Escape' && !semFechar) {
        e.preventDefault();
        fechar.current();
        return;
      }
      if (e.key !== 'Tab' || !el) return;
      const itens = Array.from(el.querySelectorAll<HTMLElement>(FOCAVEIS));
      if (itens.length === 0) return;
      const ini = itens[0]!;
      const fim = itens[itens.length - 1]!;
      if (e.shiftKey && document.activeElement === ini) {
        e.preventDefault();
        fim.focus();
      } else if (!e.shiftKey && document.activeElement === fim) {
        e.preventDefault();
        ini.focus();
      }
    }
    // Botão voltar do Android: fecha o diálogo em vez de sair da tela.
    function aoVoltar(e: Event) {
      if (semFechar) return;
      e.preventDefault();
      fechar.current();
    }
    document.addEventListener('keydown', aoTeclar);
    window.addEventListener(EVENTO_VOLTAR, aoVoltar);
    return () => {
      document.removeEventListener('keydown', aoTeclar);
      window.removeEventListener(EVENTO_VOLTAR, aoVoltar);
      anterior?.focus?.();
    };
  }, [aberto, semFechar]);

  if (!aberto) return null;
  return createPortal(
    <div
      className={s.fundo}
      onMouseDown={(e) => e.target === e.currentTarget && !semFechar && onFechar()}
    >
      <div
        ref={caixa}
        className={s.caixa}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-titulo`}
        aria-describedby={descricao ? `${id}-desc` : undefined}
        tabIndex={-1}
      >
        {!semFechar ? (
          <button type="button" className={s.fechar} onClick={onFechar} aria-label="Fechar">
            <Icone nome="fechar" />
          </button>
        ) : null}
        <h2 id={`${id}-titulo`} className={s.titulo}>
          {titulo}
        </h2>
        {descricao ? (
          <div id={`${id}-desc`} className={s.descricao}>
            {descricao}
          </div>
        ) : null}
        {children}
        {rodape ? <div className={s.rodape}>{rodape}</div> : null}
      </div>
    </div>,
    document.body,
  );
}
