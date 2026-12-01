/** Peças do painel /super (A14): filtros na URL, ação crítica, operação na fila e CSV. */
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { formatarDia } from '@kondify/shared';
import { chamar } from '../../api/cliente';
import type { RespostaDe } from '../../api/tipos';
import { useAcao } from '../../gestao/painel/comum';
import { Aviso, Botao, Campo, Modal, type VarianteBotao } from '../../ui';
import s from './Super.module.css';

export { formatarDataHora } from '../../gestao/painel/comum';
export const dia = (d: string | null | undefined) => (d ? formatarDia(d) : '—');

/** Filtros guardados na URL (voltar e compartilhar o link mantêm a lista igual). */
export function useFiltros<K extends string>(chaves: readonly K[]) {
  const [params, setParams] = useSearchParams();
  const valores = Object.fromEntries(chaves.map((k) => [k, params.get(k) ?? ''])) as Record<
    K,
    string
  >;
  const definir = (novos: Partial<Record<K, string>>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(novos) as [K, string][]) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    setParams(p, { replace: true });
  };
  /** Só os preenchidos, para a query da API. */
  const query = Object.fromEntries(Object.entries(valores).filter(([, v]) => v)) as Partial<
    Record<K, string>
  >;
  return { valores, definir, query };
}

export const ROTULO_SITUACAO: Record<string, string> = {
  piloto: 'Em teste',
  ativa: 'Ativa',
  inadimplente: 'Inadimplente',
  suspensa: 'Suspensa',
  cancelada: 'Cancelada',
  pendente: 'Pendente',
  paga: 'Paga',
  vencida: 'Vencida',
  estornada: 'Estornada',
  enviado: 'Enviado',
  falhou: 'Falhou',
  executando: 'Executando',
  concluido: 'Concluído',
  morto: 'Falha definitiva',
  ok: 'Ok',
  atencao: 'Atenção',
  falha: 'Falha',
  sem_informacao: 'Sem informação',
};
const TOM: Record<string, string> = {
  ativa: 'ok',
  paga: 'ok',
  enviado: 'ok',
  concluido: 'ok',
  ok: 'ok',
  piloto: 'info',
  pendente: 'info',
  executando: 'info',
  inadimplente: 'atencao',
  vencida: 'atencao',
  atencao: 'atencao',
  falhou: 'atencao',
  sem_informacao: 'neutro',
  suspensa: 'falha',
  cancelada: 'neutro',
  estornada: 'falha',
  morto: 'falha',
  falha: 'falha',
};

/** Selo com texto (a cor nunca é a única informação). */
export function Selo({ valor, texto }: { valor: string; texto?: string }) {
  return (
    <span className={`${s.selo} ${s[`selo_${TOM[valor] ?? 'neutro'}`] ?? ''}`}>
      {texto ?? ROTULO_SITUACAO[valor] ?? valor}
    </span>
  );
}

export const OPCOES_SITUACAO = ['piloto', 'ativa', 'inadimplente', 'suspensa', 'cancelada'].map(
  (valor) => ({ valor, rotulo: ROTULO_SITUACAO[valor]! }),
);

/** Baixa o CSV que a API montou (já protegido contra fórmula). */
export function baixarCsv({ nome, conteudo }: { nome: string; conteudo: string }) {
  const url = URL.createObjectURL(new Blob([conteudo], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = nome;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type Operacao = RespostaDe<'superOperacao'>;

/** Acompanha uma operação da fila até terminar: nunca mostra sucesso antes. */
export function useOperacao(id: string | null) {
  return useQuery({
    queryKey: ['superOperacao', id],
    queryFn: ({ signal }) => chamar('superOperacao', { signal, params: { id: id! } }),
    enabled: !!id,
    refetchInterval: (q) =>
      q.state.data && ['concluido', 'morto'].includes(q.state.data.status) ? false : 2000,
  });
}

export function SituacaoOperacao({ operacao }: { operacao: Operacao | undefined | null }) {
  if (!operacao) return null;
  if (operacao.status === 'concluido')
    return <Aviso tipo="sucesso">Concluído. O Asaas confirmou a operação.</Aviso>;
  if (operacao.status === 'morto')
    return (
      <Aviso tipo="erro" titulo="A operação parou">
        {operacao.ultimoErro ?? 'Sem detalhe.'} Veja as pendências em Assinaturas antes de tentar de
        novo.
      </Aviso>
    );
  return (
    <Aviso tipo="info" titulo="Em processamento">
      O pedido está na fila do worker. Esta tela atualiza sozinha.
      {operacao.status === 'falhou' && operacao.ultimoErro
        ? ` Última tentativa: ${operacao.ultimoErro}`
        : ''}
    </Aviso>
  );
}

/**
 * Ação crítica: confirmação com motivo (vai para a auditoria). A chave de idempotência nasce ao
 * abrir: clicar duas vezes em Confirmar envia o mesmo pedido, que a API reconhece.
 */
export function AcaoCritica({
  rotulo,
  titulo,
  descricao,
  variante = 'secundario',
  confirmar = 'Confirmar',
  atualizar,
  sucesso,
  acao,
  podeConfirmar = true,
  children,
  aoConcluir,
}: {
  rotulo: string;
  titulo: string;
  descricao: ReactNode;
  variante?: VarianteBotao;
  confirmar?: string;
  atualizar: string[];
  sucesso?: string;
  acao: (d: { motivo: string; chave: string }) => Promise<unknown>;
  podeConfirmar?: boolean;
  children?: ReactNode;
  aoConcluir?: (r: unknown) => void;
}) {
  const [aberto, setAberto] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [chave, setChave] = useState('');
  const { enviando, executar, aviso, campos } = useAcao(...atualizar);
  const abrir = () => {
    setMotivo('');
    setChave(crypto.randomUUID());
    setAberto(true);
  };
  return (
    <>
      <Botao variante={variante} tamanho="pequeno" onClick={abrir}>
        {rotulo}
      </Botao>
      <Modal
        aberto={aberto}
        titulo={titulo}
        descricao={descricao}
        onFechar={() => setAberto(false)}
        rodape={
          <div className={s.linha}>
            <Botao variante="secundario" onClick={() => setAberto(false)}>
              Cancelar
            </Botao>
            <Botao
              variante={variante === 'perigo' ? 'perigo' : 'primario'}
              carregando={enviando}
              disabled={!motivo.trim() || !podeConfirmar}
              onClick={() => {
                let resultado: unknown;
                void executar(async () => {
                  resultado = await acao({ motivo: motivo.trim(), chave });
                }, sucesso).then((ok) => {
                  if (!ok) return;
                  setAberto(false);
                  aoConcluir?.(resultado);
                });
              }}
            >
              {confirmar}
            </Botao>
          </div>
        }
      >
        {aviso}
        {children}
        <Campo
          rotulo="Motivo (fica na auditoria)"
          valor={motivo}
          onValor={setMotivo}
          maxLength={500}
          erro={campos.motivo}
          data-autofoco
        />
      </Modal>
    </>
  );
}

/** Título da página com ações à direita. */
export function Cabecalho({ titulo, children }: { titulo: string; children?: ReactNode }) {
  return (
    <div className={s.cabecalho}>
      <h1>{titulo}</h1>
      {children ? <div className={s.linha}>{children}</div> : null}
    </div>
  );
}

/** Número em destaque (cartões da visão geral). */
export function Numero({
  rotulo,
  children,
  link,
}: {
  rotulo: string;
  children: ReactNode;
  link?: ReactNode;
}) {
  return (
    <div className={s.numero}>
      <span className={s.numeroRotulo}>{rotulo}</span>
      <strong className={s.numeroValor}>{children}</strong>
      {link}
    </div>
  );
}
