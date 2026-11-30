/**
 * Peças das telas da comunidade, sobre as do financeiro e do painel: página, lista por cursor,
 * formulário livre em diálogo, texto longo, escolha de vários itens e horário de São Paulo.
 */
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { FUSO } from '@kondify/shared';
import type { NomeRota } from '@kondify/shared/api';
import { ErroApi, chamar } from '../../api/cliente';
import type { QueryDe, RespostaDe } from '../../api/tipos';
import { Botao, Modal, Seletor, type OpcaoSeletor, type VarianteBotao } from '../../ui';
import campo from '../../ui/Campo.module.css';
import { useAcao, usePaginada } from '../painel/comum';
import s from '../painel/Comum.module.css';

/** Primeira parte da chave das consultas de `useDados`, que toda `Acao` busca de novo ao gravar. */
const CHAVE = 'financeiro';

type RotaPaginada = Extract<
  NomeRota,
  'comunicadosListar' | 'reservasListar' | 'ocorrenciasListar' | 'documentosListar' | 'multasListar'
>;
type Item<N extends RotaPaginada> = RespostaDe<N> extends { itens: (infer I)[] } ? I : never;
const pedirPagina = chamar as unknown as <N extends RotaPaginada>(
  nome: N,
  opcoes: { query: object; signal: AbortSignal },
) => Promise<{ itens: Item<N>[]; proximoCursor: string | null }>;

export function usePaginas<N extends RotaPaginada>(rota: N, query: QueryDe<N>) {
  return usePaginada<Item<N>>([CHAVE, 'comunidade', rota, query], (cursor, signal) =>
    pedirPagina(rota, { signal, query: { ...(query as object), cursor } }),
  );
}

export function Pagina({
  titulo,
  acoes,
  children,
}: {
  titulo: string;
  acoes?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={s.pilha}>
      <h1>{titulo}</h1>
      {acoes ? <div className={s.linha}>{acoes}</div> : null}
      {children}
    </div>
  );
}

/** Texto escrito por pessoas, com as quebras de linha. */
export const Texto = ({ children }: { children: string }) => <p className={s.texto}>{children}</p>;

export const opcoesDe = (rotulos: Record<string, string>): OpcaoSeletor[] =>
  Object.entries(rotulos).map(([valor, rotulo]) => ({ valor, rotulo }));

/** Erro de um campo conferido na tela, no mesmo formato dos que vêm da API. */
export const erroNoCampo = (nome: string, mensagem: string) =>
  new ErroApi(mensagem, 400, 'validacao', { [nome]: mensagem });

/** Botão que abre um diálogo. O conteúdo só existe aberto: cada abertura começa do zero. */
export function Abrir({
  rotulo,
  variante = 'secundario',
  children,
}: {
  rotulo: string;
  variante?: VarianteBotao;
  children: (fechar: () => void) => ReactNode;
}) {
  const [aberto, setAberto] = useState(false);
  return (
    <>
      <Botao tamanho="pequeno" variante={variante} onClick={() => setAberto(true)}>
        {rotulo}
      </Botao>
      {aberto ? children(() => setAberto(false)) : null}
    </>
  );
}

/** Diálogo com formulário. `children` recebe os erros por campo que a API devolveu. */
export function Formulario({
  titulo,
  descricao,
  sucesso,
  enviar,
  fechar,
  children,
}: {
  titulo: string;
  descricao?: ReactNode;
  sucesso: string;
  enviar: () => Promise<unknown>;
  fechar: () => void;
  children: (erros: Record<string, string>) => ReactNode;
}) {
  const { enviando, campos, executar, aviso } = useAcao(CHAVE);
  // O estado só muda no próximo desenho; a ref barra o clique duplo na hora.
  const emCurso = useRef(false);
  async function aoEnviar(e: FormEvent) {
    e.preventDefault();
    if (emCurso.current) return;
    emCurso.current = true;
    const deuCerto = await executar(enviar, sucesso);
    emCurso.current = false;
    if (deuCerto) fechar();
  }
  return (
    <Modal aberto titulo={titulo} descricao={descricao} onFechar={fechar} semFechar={enviando}>
      <form onSubmit={(e) => void aoEnviar(e)} noValidate>
        {aviso}
        {children(campos)}
        <Botao type="submit" carregando={enviando}>
          Confirmar
        </Botao>
      </form>
    </Modal>
  );
}

/** Campo de várias linhas, com o visual e a acessibilidade do `Campo`. */
export function TextoLongo({
  rotulo,
  valor,
  onValor,
  erro,
  maxLength,
  opcional,
}: {
  rotulo: string;
  valor: string;
  onValor: (v: string) => void;
  erro?: string;
  maxLength: number;
  opcional?: boolean;
}) {
  const id = useId();
  return (
    <div className={campo.campo}>
      <label htmlFor={id} className={campo.rotulo}>
        {rotulo}
        {opcional ? ' (opcional)' : ''}
      </label>
      <div className={`${campo.caixa} ${erro ? campo.comErro : ''}`}>
        <textarea
          id={id}
          className={campo.input}
          rows={6}
          maxLength={maxLength}
          value={valor}
          onChange={(e) => onValor(e.target.value)}
          aria-invalid={erro ? true : undefined}
          aria-describedby={erro ? `${id}-erro` : undefined}
        />
      </div>
      {erro ? (
        <p id={`${id}-erro`} className={campo.erro} role="alert">
          {erro}
        </p>
      ) : null}
    </div>
  );
}

/** Escolha de vários itens: cada escolhido vira um botão que o remove. */
export function Varios({
  rotulo,
  opcoes,
  escolhidos,
  onEscolhidos,
  erro,
}: {
  rotulo: string;
  opcoes: readonly OpcaoSeletor[];
  escolhidos: string[];
  onEscolhidos: (ids: string[]) => void;
  erro?: string;
}) {
  return (
    <>
      <Seletor
        rotulo={rotulo}
        vazio="Adicionar"
        valor=""
        erro={erro}
        onValor={(v) => v && onEscolhidos([...escolhidos, v])}
        opcoes={opcoes.filter((o) => !escolhidos.includes(o.valor))}
      />
      <div className={s.linha}>
        {escolhidos.map((id) => (
          <Botao
            key={id}
            tamanho="pequeno"
            variante="secundario"
            onClick={() => onEscolhidos(escolhidos.filter((x) => x !== id))}
          >
            Remover {opcoes.find((o) => o.valor === id)?.rotulo}
          </Botao>
        ))}
      </div>
    </>
  );
}

/* ------------------------------------------------ horário de São Paulo */

// shortcut: offset fixo porque o Brasil não tem horário de verão; se voltar, calcular pelo FUSO.
export const deSaoPaulo = (local: string) => `${local}:00-03:00`;

const LOCAL = new Intl.DateTimeFormat('sv-SE', {
  timeZone: FUSO,
  dateStyle: 'short',
  timeStyle: 'short',
});
/** Instante no formato do campo `datetime-local`, no horário de São Paulo. */
export const paraSaoPaulo = (iso: string) => LOCAL.format(new Date(iso)).replace(' ', 'T');
