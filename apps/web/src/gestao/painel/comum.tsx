/** Peças comuns das telas de gestão do condomínio: consultas, ações, confirmação e permissão. */
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import type { PapelCondominio } from '@kondify/shared';
import { camposDoErro, mensagemDeErro } from '../../api/cliente';
import { useMe } from '../../api/consultas';
import { useCondominioArmazenado } from '../../api/estado';
import { papeisNoCondominio } from '../../app/areas';
import { Aviso, Botao, Carregando, ErroTela, Modal, useToast } from '../../ui';
import s from './Comum.module.css';

/** Só esconde o que o papel não pode usar: quem decide é a API. */
export function usePode(grupo: readonly PapelCondominio[]): boolean {
  const me = useMe();
  const condominio = useCondominioArmazenado();
  return !!me.data && papeisNoCondominio(me.data, condominio).some((p) => grupo.includes(p));
}

/** O condomínio entra na chave: trocar de condomínio nunca mostra dado do anterior. */
function useChave([nome, ...resto]: readonly unknown[]) {
  return [nome, useCondominioArmazenado(), ...resto];
}

export function useConsulta<T>(
  chave: readonly unknown[],
  buscar: (signal: AbortSignal) => Promise<T>,
  habilitada = true,
) {
  return useQuery({
    queryKey: useChave(chave),
    queryFn: ({ signal }) => buscar(signal),
    enabled: habilitada,
  });
}

interface Pagina<T> {
  itens: T[];
  proximoCursor: string | null;
}

export function usePaginada<T>(
  chave: readonly unknown[],
  buscar: (cursor: string | undefined, signal: AbortSignal) => Promise<Pagina<T>>,
  habilitada = true,
) {
  return useInfiniteQuery({
    queryKey: useChave(chave),
    queryFn: ({ pageParam, signal }) => buscar(pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (p) => p.proximoCursor ?? undefined,
    enabled: habilitada,
  });
}

interface Consulta<T> {
  data: T | undefined;
  error: unknown;
  refetch: () => unknown;
}

/** Carregando, erro com "Tentar de novo" ou o conteúdo. */
export function Conteudo<T>({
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

export function Lista<T>({
  consulta,
  children,
}: {
  consulta: ReturnType<typeof usePaginada<T>>;
  children: (itens: T[]) => ReactNode;
}) {
  return (
    <Conteudo consulta={consulta}>
      {(dados) => (
        <>
          {children(dados.pages.flatMap((p) => p.itens))}
          {consulta.hasNextPage ? (
            <Botao
              variante="secundario"
              carregando={consulta.isFetchingNextPage}
              onClick={() => void consulta.fetchNextPage()}
            >
              Carregar mais
            </Botao>
          ) : null}
        </>
      )}
    </Conteudo>
  );
}

/** Estado de uma ação (enviando, erro e campos); atualiza as consultas citadas no sucesso. */
export function useAcao(...atualizar: string[]) {
  const cliente = useQueryClient();
  const avisar = useToast();
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [campos, setCampos] = useState<Record<string, string>>({});
  async function executar(acao: () => Promise<unknown>, sucesso?: string): Promise<boolean> {
    setEnviando(true);
    setErro(null);
    setCampos({});
    try {
      await acao();
      for (const nome of atualizar) void cliente.invalidateQueries({ queryKey: [nome] });
      if (sucesso) avisar(sucesso, 'sucesso');
      return true;
    } catch (e) {
      setErro(mensagemDeErro(e));
      setCampos(camposDoErro(e));
      return false;
    } finally {
      setEnviando(false);
    }
  }
  return {
    enviando,
    campos,
    executar,
    setCampos,
    aviso: erro ? <Aviso tipo="erro">{erro}</Aviso> : null,
  };
}

/** Botão que abre a confirmação de uma ação que não dá para desfazer. */
export function BotaoConfirmar({
  rotulo,
  titulo,
  texto,
  acao,
  sucesso,
  atualizar,
}: {
  rotulo: string;
  titulo: string;
  texto: string;
  acao: () => Promise<unknown>;
  sucesso: string;
  atualizar: string[];
}) {
  const [aberto, setAberto] = useState(false);
  const { enviando, executar, aviso } = useAcao(...atualizar);
  return (
    <>
      <Botao variante="perigo" tamanho="pequeno" onClick={() => setAberto(true)}>
        {rotulo}
      </Botao>
      <Modal
        aberto={aberto}
        titulo={titulo}
        descricao={texto}
        onFechar={() => setAberto(false)}
        rodape={
          <div className={s.linha}>
            <Botao variante="secundario" data-autofoco onClick={() => setAberto(false)}>
              Cancelar
            </Botao>
            <Botao
              variante="perigo"
              carregando={enviando}
              onClick={() =>
                void executar(acao, sucesso).then((ok) => {
                  if (ok) setAberto(false);
                })
              }
            >
              Confirmar
            </Botao>
          </div>
        }
      >
        {aviso}
      </Modal>
    </>
  );
}

const DATA_HORA = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'America/Sao_Paulo',
});
export const formatarDataHora = (iso: string) => DATA_HORA.format(new Date(iso));
