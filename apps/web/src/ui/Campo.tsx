import {
  useId,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';
import { Icone } from './Icone';
import s from './Campo.module.css';

interface Comum {
  rotulo: string;
  erro?: string | null;
  /** Texto de ajuda abaixo do campo. */
  ajuda?: ReactNode;
  /** Mostra "(opcional)" ao lado do rótulo. */
  opcional?: boolean;
}

function useIds(id: string | undefined) {
  const gerado = useId();
  const idCampo = id ?? `campo-${gerado}`;
  return { idCampo, idErro: `${idCampo}-erro`, idAjuda: `${idCampo}-ajuda` };
}

function Rotulo({
  htmlFor,
  rotulo,
  opcional,
}: {
  htmlFor: string;
  rotulo: string;
  opcional?: boolean;
}) {
  return (
    <label htmlFor={htmlFor} className={s.rotulo}>
      {rotulo}
      {opcional ? <span className={s.opcional}> (opcional)</span> : null}
    </label>
  );
}

function Rodape({ erro, ajuda, idErro, idAjuda }: Comum & { idErro: string; idAjuda: string }) {
  return (
    <>
      {ajuda && !erro ? (
        <p id={idAjuda} className={s.ajuda}>
          {ajuda}
        </p>
      ) : null}
      {erro ? (
        <p id={idErro} className={s.erro} role="alert">
          <Icone nome="alerta" tamanho={16} />
          <span>{erro}</span>
        </p>
      ) : null}
    </>
  );
}

export interface CampoProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'>,
    Comum {
  valor: string;
  onValor: (valor: string) => void;
  /** Senha com botão de mostrar/ocultar. */
  senha?: boolean;
}

/** Campo de texto: rótulo sempre visível, erro ligado por aria-describedby e aria-invalid. */
export function Campo({
  rotulo,
  valor,
  onValor,
  erro,
  ajuda,
  opcional,
  senha = false,
  id,
  type,
  ...resto
}: CampoProps) {
  const { idCampo, idErro, idAjuda } = useIds(id);
  const [visivel, setVisivel] = useState(false);
  const descritores = [erro ? idErro : null, ajuda && !erro ? idAjuda : null]
    .filter(Boolean)
    .join(' ');
  return (
    <div className={s.campo}>
      <Rotulo htmlFor={idCampo} rotulo={rotulo} opcional={opcional} />
      <div className={[s.caixa, erro ? s.comErro : ''].join(' ')}>
        <input
          {...resto}
          id={idCampo}
          className={s.input}
          value={valor}
          onChange={(e) => onValor(e.target.value)}
          aria-invalid={erro ? true : undefined}
          aria-describedby={descritores || undefined}
          type={senha ? (visivel ? 'text' : 'password') : type}
        />
        {senha ? (
          <button
            type="button"
            className={s.olho}
            onClick={() => setVisivel((v) => !v)}
            aria-label={visivel ? 'Ocultar senha' : 'Mostrar senha'}
            aria-pressed={visivel}
          >
            <Icone nome={visivel ? 'olhoFechado' : 'olho'} />
          </button>
        ) : null}
      </div>
      <Rodape erro={erro} ajuda={ajuda} idErro={idErro} idAjuda={idAjuda} rotulo={rotulo} />
    </div>
  );
}

export interface OpcaoSeletor {
  valor: string;
  rotulo: string;
  desabilitada?: boolean;
}

export interface SeletorProps
  extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'value'>,
    Comum {
  valor: string;
  onValor: (valor: string) => void;
  opcoes: readonly OpcaoSeletor[];
  /** Primeira opção vazia (ex.: "Selecione"). */
  vazio?: string;
}

/** Seleção nativa (acessível em leitores de tela e no teclado do celular). */
export function Seletor({
  rotulo,
  valor,
  onValor,
  opcoes,
  vazio,
  erro,
  ajuda,
  opcional,
  id,
  ...resto
}: SeletorProps) {
  const { idCampo, idErro, idAjuda } = useIds(id);
  const descritores = [erro ? idErro : null, ajuda && !erro ? idAjuda : null]
    .filter(Boolean)
    .join(' ');
  return (
    <div className={s.campo}>
      <Rotulo htmlFor={idCampo} rotulo={rotulo} opcional={opcional} />
      <div className={[s.caixa, erro ? s.comErro : ''].join(' ')}>
        <select
          {...resto}
          id={idCampo}
          className={s.input}
          value={valor}
          onChange={(e) => onValor(e.target.value)}
          aria-invalid={erro ? true : undefined}
          aria-describedby={descritores || undefined}
        >
          {vazio !== undefined ? <option value="">{vazio}</option> : null}
          {opcoes.map((o) => (
            <option key={o.valor} value={o.valor} disabled={o.desabilitada}>
              {o.rotulo}
            </option>
          ))}
        </select>
      </div>
      <Rodape erro={erro} ajuda={ajuda} idErro={idErro} idAjuda={idAjuda} rotulo={rotulo} />
    </div>
  );
}

/** Caixa de marcação com rótulo rico (ex.: aceite dos termos com links). */
export function CaixaMarcacao({
  marcado,
  onMarcado,
  children,
  erro,
  id,
}: {
  marcado: boolean;
  onMarcado: (v: boolean) => void;
  children: ReactNode;
  erro?: string | null;
  id?: string;
}) {
  const { idCampo, idErro, idAjuda } = useIds(id);
  return (
    <div>
      <div className={s.marcacao}>
        <input
          id={idCampo}
          type="checkbox"
          checked={marcado}
          onChange={(e) => onMarcado(e.target.checked)}
          aria-invalid={erro ? true : undefined}
          aria-describedby={erro ? idErro : undefined}
        />
        <label htmlFor={idCampo}>{children}</label>
      </div>
      <Rodape erro={erro} idErro={idErro} idAjuda={idAjuda} rotulo="" />
    </div>
  );
}
