import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Icone } from './Icone';
import s from './Toast.module.css';

export type TipoToast = 'info' | 'sucesso' | 'erro';
interface ItemToast {
  id: number;
  texto: string;
  tipo: TipoToast;
}

type Mostrar = (texto: string, tipo?: TipoToast) => void;
const ContextoToast = createContext<Mostrar>(() => undefined);

/** Mensagens curtas ("Código copiado"), anunciadas por aria-live. */
export function ProvedorToast({
  children,
  duracaoMs = 3200,
}: {
  children: ReactNode;
  duracaoMs?: number;
}) {
  const [itens, setItens] = useState<ItemToast[]>([]);
  const proximo = useRef(1);
  const timers = useRef(new Set<number>());
  useEffect(() => {
    const ativos = timers.current;
    return () => ativos.forEach((t) => window.clearTimeout(t));
  }, []);
  const mostrar = useCallback<Mostrar>(
    (texto, tipo = 'info') => {
      const id = proximo.current++;
      setItens((l) => [...l.slice(-2), { id, texto, tipo }]);
      const timer = window.setTimeout(() => {
        timers.current.delete(timer);
        setItens((l) => l.filter((i) => i.id !== id));
      }, duracaoMs);
      timers.current.add(timer);
    },
    [duracaoMs],
  );
  return (
    <ContextoToast.Provider value={mostrar}>
      {children}
      <div className={s.area} aria-live="polite">
        {itens.map((i) => (
          <div key={i.id} className={[s.toast, s[i.tipo]].join(' ')} role="status">
            <Icone nome={i.tipo === 'erro' ? 'alerta' : i.tipo === 'sucesso' ? 'check' : 'info'} />
            <span>{i.texto}</span>
          </div>
        ))}
      </div>
    </ContextoToast.Provider>
  );
}

export function useToast(): Mostrar {
  return useContext(ContextoToast);
}
