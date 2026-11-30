/** Peças das telas do morador e da portaria, sobre as que a gestão já usa. */
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { Outlet } from 'react-router-dom';
import type { NomeRota } from '@kondify/shared/api';
import { ErroApi, MENSAGEM_SEM_CONEXAO, chamar } from '../api/cliente';
import { useMe } from '../api/consultas';
import { useCondominioArmazenado } from '../api/estado';
import type { QueryDe, RespostaDe } from '../api/tipos';
import { condominioEfetivo } from '../app/areas';
import { Consultar } from '../gestao/financeiro/comum';
import { Lista, usePaginada } from '../gestao/painel/comum';
import { conferirDonoDoPush } from '../nativo/push';
import { Botao, ErroTela, Seletor, useToast } from '../ui';
import s from './m.module.css';

/** Primeira parte da chave de `useDados`: toda gravação busca de novo o que usa esta chave. */
export const CHAVE = 'financeiro';

/** Remonta a tela ao trocar de condomínio: nem formulário, código ou conversa do anterior fica. */
export function PorCondominio() {
  const eu = useMe().data?.id;
  useEffect(() => {
    if (eu) void conferirDonoDoPush(eu);
  }, [eu]);
  return <Outlet key={useCondominioArmazenado()} />;
}

/** Unidades da pessoa no condomínio ativo. */
export function useMinhasUnidades() {
  const armazenado = useCondominioArmazenado();
  const { data: me } = useMe();
  const ativo = me ? condominioEfetivo(me, armazenado) : null;
  return (me?.membros ?? []).flatMap((m) =>
    m.condominioId === ativo && m.papel === 'morador' && m.unidadeId
      ? [{ id: m.unidadeId, rotulo: m.unidadeRotulo ?? 'Minha unidade', subtipo: m.subtipo }]
      : [],
  );
}

type Unidade = ReturnType<typeof useMinhasUnidades>[number];

/** Só aparece para quem tem mais de uma unidade. */
export function SeletorMinhaUnidade({
  unidades,
  valor,
  onValor,
  erro,
}: {
  unidades: readonly Pick<Unidade, 'id' | 'rotulo'>[];
  valor: string;
  onValor: (id: string) => void;
  erro?: string;
}) {
  if (unidades.length < 2 && !erro) return null;
  return (
    <Seletor
      rotulo="Unidade"
      valor={valor}
      onValor={onValor}
      erro={erro}
      opcoes={unidades.map((u) => ({ valor: u.id, rotulo: u.rotulo }))}
    />
  );
}

/* ------------------------------------------------------------------ consultas */

interface Consulta<T> {
  data: T | undefined;
  error: unknown;
  fetchStatus: string;
  refetch: () => unknown;
}

/** Sem rede e sem dados, a consulta fica pausada: avisa, em vez de carregar para sempre. */
const semRede = (c: Consulta<unknown>) => c.data === undefined && c.fetchStatus === 'paused';

const SemRede = ({ consulta }: { consulta: Consulta<unknown> }) => (
  <ErroTela mensagem={MENSAGEM_SEM_CONEXAO} onTentar={() => void consulta.refetch()} />
);

export function Ver<T>(props: { consulta: Consulta<T>; children: (dados: T) => ReactNode }) {
  return semRede(props.consulta) ? <SemRede consulta={props.consulta} /> : <Consultar {...props} />;
}

type RotaPaginada = Extract<
  NomeRota,
  | 'mCobrancas'
  | 'comunicadosListar'
  | 'reservasListar'
  | 'ocorrenciasListar'
  | 'multasListar'
  | 'documentosListar'
  | 'encomendasListar'
  | 'visitantesListar'
  | 'livroPortariaListar'
  | 'assembleiasListar'
>;
type Item<N extends RotaPaginada> = RespostaDe<N> extends { itens: (infer I)[] } ? I : never;
const pedirPagina = chamar as unknown as <N extends RotaPaginada>(
  nome: N,
  opcoes: { query: object; signal: AbortSignal },
) => Promise<{ itens: Item<N>[]; proximoCursor: string | null }>;

/** Lista por cursor, com carregando, vazio, erro e sem conexão. */
export function Itens<N extends RotaPaginada>({
  rota,
  query = {} as QueryDe<N>,
  filtro = () => true,
  vazio,
  children,
}: {
  rota: N;
  query?: QueryDe<N>;
  /** Para quem também é da gestão, a API devolve todas as unidades. */
  filtro?: (item: Item<N>) => boolean;
  vazio: string;
  children: (itens: Item<N>[]) => ReactNode;
}) {
  const consulta = usePaginada<Item<N>>([CHAVE, 'lista', rota, query], (cursor, signal) =>
    pedirPagina(rota, { signal, query: { ...(query as object), cursor } }),
  );
  if (semRede(consulta)) return <SemRede consulta={consulta} />;
  return (
    <Lista consulta={consulta}>
      {(todos) => {
        const itens = todos.filter(filtro);
        if (itens.length) return children(itens);
        return <p className={s.vazio}>{consulta.hasNextPage ? 'Nada nesta parte.' : vazio}</p>;
      }}
    </Lista>
  );
}

/**
 * Para registros que a API não sabe que são repetidos: sem resposta, o servidor pode ter gravado.
 * Busca a lista de novo e manda conferir, em vez de sugerir "tente de novo".
 */
export function useConferir() {
  const cliente = useQueryClient();
  return async function conferir<T>(pedido: Promise<T>): Promise<T> {
    try {
      return await pedido;
    } catch (e) {
      if (!(e instanceof ErroApi && e.semConexao)) throw e;
      void cliente.invalidateQueries({ queryKey: [CHAVE] });
      throw new ErroApi(
        'Sem resposta do servidor: não sabemos se foi registrado. Quando a conexão voltar, confira a lista antes de repetir.',
        0,
        'sem_conexao',
      );
    }
  };
}

/* ---------------------------------------------------------------------- peças */

/** Cartões em lista (melhor que tabela em telas estreitas). */
export const Cartoes = ({ rotulo, children }: { rotulo: string; children: ReactNode }) => (
  <ul className={s.cartoes} aria-label={rotulo}>
    {children}
  </ul>
);

export const Linha = ({ children }: { children: ReactNode }) => (
  <div className={s.linha}>{children}</div>
);

/** Código longo com o botão de copiar (Pix, linha digitável, convite). */
export function Copiar({ rotulo, texto }: { rotulo: string; texto: string }) {
  const avisar = useToast();
  const [falhou, setFalhou] = useState(false);
  async function copiar() {
    try {
      await navigator.clipboard.writeText(texto);
      setFalhou(false);
      avisar('Código copiado.', 'sucesso');
    } catch {
      setFalhou(true);
    }
  }
  return (
    <div>
      <p className={s.rotulo}>{rotulo}</p>
      <p className={s.codigo}>{texto}</p>
      <Botao variante="secundario" onClick={() => void copiar()}>
        Copiar {rotulo}
      </Botao>
      {falhou ? <p role="alert">Não foi possível copiar. Selecione o código e copie.</p> : null}
    </div>
  );
}
