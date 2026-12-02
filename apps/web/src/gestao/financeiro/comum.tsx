/** Peças das telas do financeiro: consulta, lista paginada, ação com formulário e opções. */
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { diaEmSaoPaulo, lerReais, type PapelCondominio } from '@kondify/shared';
import { ROTAS, type NomeRota } from '@kondify/shared/api';
import { camposDoErro, chamar, mensagemDeErro } from '../../api/cliente';
import { useMe } from '../../api/consultas';
import { condominioAtivo, useCondominioArmazenado } from '../../api/estado';
import type { QueryDe, RespostaDe } from '../../api/tipos';
import { condominioEfetivo, papeisNoCondominio } from '../../app/areas';
import {
  Aviso,
  Botao,
  CaixaMarcacao,
  Campo,
  Carregando,
  ErroTela,
  Modal,
  Seletor,
  useToast,
  type OpcaoSeletor,
  type VarianteBotao,
} from '../../ui';
import { baixarArquivo, enviarArquivo } from './arquivos';
import s from './financeiro.module.css';

export const hoje = () => diaEmSaoPaulo(new Date());
export const mesAtual = () => hoje().slice(0, 7);

/** Esconde ações que a API recusaria. Quem decide é sempre a API. */
export function usePode() {
  const armazenado = useCondominioArmazenado();
  const { data: me } = useMe();
  const papeis = me ? papeisNoCondominio(me, condominioEfetivo(me, armazenado)) : [];
  return (grupo: readonly PapelCondominio[]) => papeis.some((p) => grupo.includes(p));
}

/* ------------------------------------------------------------------ consultas */

const CHAVE = 'financeiro';
const chave = (nome: NomeRota, opcoes: unknown) => [CHAVE, condominioAtivo(), nome, opcoes];

/** `chamar` com as opções já montadas. Os contratos Zod conferem tudo em tempo de execução. */
const pedir = chamar as unknown as <N extends NomeRota>(
  nome: N,
  opcoes: object,
) => Promise<RespostaDe<N>>;

export function useDados<N extends NomeRota>(nome: N, opcoes: object = {}, ligada = true) {
  return useQuery({
    queryKey: chave(nome, opcoes),
    enabled: ligada,
    queryFn: ({ signal }) => pedir(nome, { ...opcoes, signal }),
  });
}

/** Gravação com os valores do formulário, já convertidos. */
export const gravar =
  <N extends NomeRota>(nome: N, params?: Record<string, string>, fixos?: Valores) =>
  (valores: Valores) =>
    pedir(nome, {
      ...(params ? { params } : {}),
      ...('corpo' in ROTAS[nome] ? { corpo: { ...fixos, ...valores } } : {}),
    });

interface Consulta<T> {
  data: T | undefined;
  error: unknown;
  refetch: () => unknown;
}

export function Consultar<T>({
  consulta,
  children,
}: {
  consulta: Consulta<T>;
  children: (dados: T) => ReactNode;
}) {
  if (consulta.data !== undefined) return <>{children(consulta.data)}</>;
  if (consulta.error)
    return (
      <ErroTela
        mensagem={mensagemDeErro(consulta.error)}
        onTentar={() => void consulta.refetch()}
      />
    );
  return <Carregando />;
}

type RotaPaginada =
  | 'cobrancasListar'
  | 'lancamentosListar'
  | 'contasPagarListar'
  | 'conciliacaoListar'
  | 'rateiosListar'
  | 'acordosListar'
  | 'prestacoesListar'
  | 'fornecedoresListar'
  | 'unidadesListar';
type Item<N extends RotaPaginada> = RespostaDe<N> extends { itens: (infer I)[] } ? I : never;
const pedirPagina = pedir as unknown as <N extends RotaPaginada>(
  nome: N,
  opcoes: { query: object },
) => Promise<{ itens: Item<N>[]; proximoCursor: string | null }>;

/** Lista por cursor com "Carregar mais". */
export function Paginada<N extends RotaPaginada>({
  rota,
  query,
  children,
}: {
  rota: N;
  query?: QueryDe<N>;
  children: (itens: Item<N>[]) => ReactNode;
}) {
  const consulta = useInfiniteQuery({
    queryKey: [...chave(rota, query), 'paginas'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      pedirPagina(rota, { query: { ...(query as object), cursor: pageParam ?? undefined } }),
    getNextPageParam: (pagina) => pagina.proximoCursor,
  });
  return (
    <Consultar consulta={consulta}>
      {({ pages }) => (
        <>
          {children(pages.flatMap((p) => p.itens))}
          {consulta.hasNextPage ? (
            <div>
              <Botao
                variante="secundario"
                carregando={consulta.isFetchingNextPage}
                onClick={() => void consulta.fetchNextPage()}
              >
                Carregar mais
              </Botao>
            </div>
          ) : null}
        </>
      )}
    </Consultar>
  );
}

/** Todas as páginas, para listas de opções (unidades, fornecedores). */
export function useTodos<N extends RotaPaginada>(rota: N, query: object = {}, ligada = true) {
  return useQuery({
    queryKey: [...chave(rota, query), 'todos'],
    enabled: ligada,
    queryFn: async () => {
      const itens: Item<N>[] = [];
      let cursor: string | null | undefined;
      do {
        const p = await pedirPagina(rota, {
          query: { ...query, limite: 100, cursor: cursor ?? undefined },
        });
        itens.push(...p.itens);
        cursor = p.proximoCursor;
      } while (cursor);
      return itens;
    },
  });
}

/** Depois de qualquer gravação, tudo do financeiro é buscado de novo: um valor afeta o outro. */
export function useAtualizar() {
  const cliente = useQueryClient();
  return () => cliente.invalidateQueries({ queryKey: [CHAVE] });
}

/* ---------------------------------------------------------------------- opções */

export function useContas(): OpcaoSeletor[] {
  const { data } = useDados('contasFinanceirasListar');
  return (data?.itens ?? []).filter((c) => c.ativa).map((c) => ({ valor: c.id, rotulo: c.nome }));
}

export function usePlanos(natureza: 'receita' | 'despesa'): OpcaoSeletor[] {
  const { data } = useDados('planoContasListar');
  return (data?.itens ?? [])
    .filter((p) => p.ativo && p.natureza === natureza)
    .map((p) => ({ valor: p.id, rotulo: `${p.codigo} ${p.nome}` }));
}

export function useUnidades(): OpcaoSeletor[] {
  const { data } = useTodos('unidadesListar');
  return (data ?? []).map((u) => ({ valor: u.id, rotulo: u.rotulo }));
}

export function useFornecedores(): OpcaoSeletor[] {
  const { data } = useTodos('fornecedoresListar');
  return (data ?? []).map((x) => ({ valor: x.id, rotulo: x.nome }));
}

/* ------------------------------------------------------------------ formulário */

export interface CampoForm {
  nome: string;
  rotulo: string;
  /** `dinheiro` vira centavos e `arquivo` vira o id do arquivo enviado. */
  tipo?: 'texto' | 'dinheiro' | 'dia' | 'mes' | 'inteiro' | 'selecao' | 'arquivo' | 'marcacao';
  opcoes?: readonly OpcaoSeletor[];
  opcional?: boolean;
  ajuda?: string;
  inicial?: string;
  /** Extensões aceitas no seletor de arquivo. */
  aceita?: string;
}

export type Valores = Record<string, unknown>;

const TIPO_INPUT: Record<string, string> = { dia: 'date', mes: 'month' };

function converter(c: CampoForm, texto: string): { valor?: unknown; erro?: string } {
  const t = texto.trim();
  if (c.tipo === 'marcacao') return { valor: t === 'sim' };
  if (!t) return c.opcional ? {} : { erro: 'Campo obrigatório.' };
  if (c.tipo === 'dinheiro') {
    const centavos = lerReais(t);
    return centavos === null ? { erro: 'Valor inválido. Exemplo: 1.234,56.' } : { valor: centavos };
  }
  if (c.tipo === 'inteiro')
    return /^\d{1,9}$/.test(t) ? { valor: Number(t) } : { erro: 'Informe um número inteiro.' };
  return { valor: t };
}

function Entrada({
  campo: c,
  valor,
  erro,
  onValor,
  onArquivo,
}: {
  campo: CampoForm;
  valor: string;
  erro?: string;
  onValor: (v: string) => void;
  onArquivo: (a: File | undefined) => void;
}) {
  const id = useId();
  if (c.tipo === 'marcacao')
    return (
      <CaixaMarcacao
        marcado={valor === 'sim'}
        onMarcado={(v) => onValor(v ? 'sim' : '')}
        erro={erro}
      >
        {c.rotulo}
      </CaixaMarcacao>
    );
  const comum = { rotulo: c.rotulo, valor, onValor, erro, ajuda: c.ajuda, opcional: c.opcional };
  if (c.tipo === 'selecao')
    return (
      <Seletor {...comum} opcoes={c.opcoes ?? []} vazio={c.opcional ? 'Nenhum' : 'Selecione'} />
    );
  if (c.tipo === 'arquivo')
    return (
      <div>
        <label htmlFor={id}>
          {c.rotulo}
          {c.opcional ? ' (opcional)' : ''}
        </label>
        {/* Não controlado: o navegador não deixa definir o valor de um campo de arquivo. */}
        <input
          id={id}
          type="file"
          accept={c.aceita ?? '.pdf,.png,.jpg,.jpeg,.webp'}
          aria-invalid={erro ? true : undefined}
          aria-describedby={erro ? `${id}-erro` : undefined}
          onChange={(e) => {
            const arquivo = e.target.files?.[0];
            onArquivo(arquivo);
            onValor(arquivo?.name ?? '');
          }}
        />
        {erro ? (
          <p id={`${id}-erro`} role="alert">
            {erro}
          </p>
        ) : null}
      </div>
    );
  return (
    <Campo
      {...comum}
      type={TIPO_INPUT[c.tipo ?? ''] ?? 'text'}
      inputMode={c.tipo === 'dinheiro' ? 'decimal' : c.tipo === 'inteiro' ? 'numeric' : undefined}
      autoComplete="off"
    />
  );
}

export interface AcaoProps<R> {
  rotulo: string;
  /** Título do diálogo (padrão: o rótulo do botão). */
  titulo?: string;
  descricao?: ReactNode;
  campos?: readonly CampoForm[];
  enviar: (valores: Valores) => Promise<R>;
  /** Mensagem de sucesso. `atencao` fica no diálogo: gravou, mas não teve o efeito esperado. */
  sucesso: string | ((resposta: R) => string | { atencao: string });
  variante?: VarianteBotao;
}

/** Botão que abre um diálogo com os campos (ou só uma confirmação) e faz a gravação. */
export function Acao<R>(props: AcaoProps<R>) {
  const [aberto, setAberto] = useState(false);
  return (
    <>
      <Botao
        tamanho="pequeno"
        variante={props.variante ?? 'secundario'}
        onClick={() => setAberto(true)}
      >
        {props.rotulo}
      </Botao>
      {/* Montado só quando aberto: cada abertura começa com os valores iniciais. */}
      {aberto ? <Dialogo {...props} fechar={() => setAberto(false)} /> : null}
    </>
  );
}

function Dialogo<R>({
  rotulo,
  titulo = rotulo,
  descricao,
  campos = [],
  enviar,
  sucesso,
  variante,
  fechar,
}: AcaoProps<R> & { fechar: () => void }) {
  const [valores, setValores] = useState<Record<string, string>>(() =>
    Object.fromEntries(campos.map((c) => [c.nome, c.inicial ?? ''])),
  );
  const [erros, setErros] = useState<Record<string, string>>({});
  const [erro, setErro] = useState<string | null>(null);
  const [atencao, setAtencao] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  // O estado só muda no próximo desenho; a ref barra o clique duplo na hora.
  const emCurso = useRef(false);
  const arquivos = useRef(new Map<string, File>());
  const enviados = useRef(new Map<File, string>());
  const atualizar = useAtualizar();
  const avisar = useToast();

  async function aoEnviar(e: FormEvent) {
    e.preventDefault();
    if (emCurso.current) return;
    const saida: Valores = {};
    const problemas: Record<string, string> = {};
    for (const c of campos) {
      const r = converter(c, valores[c.nome] ?? '');
      if (r.erro) problemas[c.nome] = r.erro;
      else if (r.valor !== undefined) saida[c.nome] = r.valor;
    }
    setErros(problemas);
    setErro(null);
    if (Object.keys(problemas).length) return;

    emCurso.current = true;
    setEnviando(true);
    try {
      for (const c of campos) {
        const arquivo = arquivos.current.get(c.nome);
        if (c.tipo !== 'arquivo' || !arquivo || saida[c.nome] === undefined) continue;
        // Se a gravação falhar, tentar de novo não envia o mesmo arquivo outra vez.
        const id = enviados.current.get(arquivo) ?? (await enviarArquivo(arquivo));
        enviados.current.set(arquivo, id);
        saida[c.nome] = id;
      }
      const resposta = await enviar(saida);
      await atualizar();
      const mensagem = typeof sucesso === 'function' ? sucesso(resposta) : sucesso;
      if (typeof mensagem !== 'string') {
        setAtencao(mensagem.atencao);
        setEnviando(false);
        return;
      }
      avisar(mensagem, 'sucesso');
      fechar();
    } catch (ex) {
      setErro(mensagemDeErro(ex));
      setErros(camposDoErro(ex));
      emCurso.current = false;
      setEnviando(false);
    }
  }

  if (atencao)
    return (
      <Modal aberto titulo={titulo} onFechar={fechar}>
        <Aviso tipo="alerta">
          <p>{atencao}</p>
        </Aviso>
      </Modal>
    );
  return (
    <Modal aberto titulo={titulo} descricao={descricao} onFechar={fechar} semFechar={enviando}>
      <form className={s.formulario} onSubmit={(e) => void aoEnviar(e)} noValidate>
        {erro ? (
          <Aviso tipo="erro">
            <p>{erro}</p>
          </Aviso>
        ) : null}
        {campos.map((c) => (
          <Entrada
            key={c.nome}
            campo={c}
            valor={valores[c.nome] ?? ''}
            erro={erros[c.nome]}
            onValor={(v) => setValores((a) => ({ ...a, [c.nome]: v }))}
            onArquivo={(a) =>
              a ? arquivos.current.set(c.nome, a) : arquivos.current.delete(c.nome)
            }
          />
        ))}
        <Botao
          type="submit"
          variante={variante === 'perigo' ? 'perigo' : 'primario'}
          carregando={enviando}
        >
          Confirmar
        </Botao>
      </form>
    </Modal>
  );
}

/** Botão de download que mostra o erro da API, se houver. */
export function Baixar({
  rota,
  params,
  nome,
  query,
  children,
}: {
  rota: NomeRota;
  params: Record<string, string>;
  nome: string;
  query?: string;
  children: ReactNode;
}) {
  const avisar = useToast();
  const [baixando, setBaixando] = useState(false);
  async function baixar() {
    setBaixando(true);
    try {
      await baixarArquivo(rota, params, nome, query);
    } catch (e) {
      avisar(mensagemDeErro(e), 'erro');
    } finally {
      setBaixando(false);
    }
  }
  return (
    <Botao
      tamanho="pequeno"
      variante="fantasma"
      carregando={baixando}
      onClick={() => void baixar()}
    >
      {children}
    </Botao>
  );
}

/* ---------------------------------------------------------------------- página */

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
    <>
      <Link className={s.voltar} to="/gestao/financeiro">
        Voltar ao financeiro
      </Link>
      <h1>{titulo}</h1>
      <div className={s.pagina}>
        {acoes ? <div className={s.acoes}>{acoes}</div> : null}
        {children}
      </div>
    </>
  );
}

export const Acoes = ({ children }: { children: ReactNode }) => (
  <div className={s.acoes}>{children}</div>
);

export const Filtros = ({ children }: { children: ReactNode }) => (
  <div className={s.linha}>{children}</div>
);

/** Pares rótulo e valor em destaque. */
export function Resumo({ itens }: { itens: [rotulo: string, valor: ReactNode][] }) {
  return (
    <dl className={s.resumo}>
      {itens.map(([rotulo, valor]) => (
        <div key={rotulo}>
          <dt>{rotulo}</dt>
          <dd>{valor}</dd>
        </div>
      ))}
    </dl>
  );
}
