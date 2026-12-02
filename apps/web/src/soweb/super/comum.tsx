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

/** Nomes dos e-mails da plataforma (`emails_plataforma.tipo`), iguais aos do catálogo. */
const ROTULO_EMAIL: Record<string, string> = {
  boas_vindas: 'Boas-vindas e início do teste',
  teste_perto_fim: 'Teste perto do fim',
  teste_encerrado: 'Teste encerrado',
  assinatura_criada: 'Assinatura criada',
  fatura_disponivel: 'Fatura disponível',
  fatura_lembrete: 'Lembrete de vencimento',
  fatura_vencida: 'Fatura vencida',
  fatura_reenviada: 'Fatura reenviada',
  pagamento_confirmado: 'Pagamento confirmado',
  estorno: 'Estorno',
  acesso_limitado: 'Acesso limitado',
  suspenso: 'Assinatura suspensa',
  restabelecido: 'Acesso restabelecido',
  liberacao_concedida: 'Liberação manual concedida',
  liberacao_perto_fim: 'Liberação perto do fim',
  liberacao_encerrada: 'Liberação encerrada',
  valor_alterado: 'Valor alterado',
  assinatura_cancelada: 'Assinatura cancelada',
  suporte_concedido: 'Acesso de suporte concedido',
  suporte_usado: 'Acesso de suporte usado',
  suporte_encerrado: 'Acesso de suporte encerrado',
  comunicado: 'Comunicado da plataforma',
};

/** Ações do superadmin e da assinatura na auditoria (sem o prefixo `super.`, `saas.`...). */
const ROTULO_ACAO: Record<string, string> = {
  acesso_liberar: 'Acesso liberado manualmente',
  acesso_bloquear: 'Acesso bloqueado manualmente',
  acesso_regra_normal: 'Acesso volta à regra normal',
  alertas_preferencias: 'Preferências de alerta alteradas',
  assinatura_alteracao_pedida: 'Alteração da assinatura pedida',
  assinatura_pedida: 'Assinatura pedida',
  auditoria_exportada: 'Auditoria exportada',
  cadastro_alterado: 'Cadastro alterado',
  cliente_criado: 'Cliente criado',
  clientes_exportados: 'Clientes exportados',
  comunicado_enviado: 'Comunicado enviado',
  email_teste: 'E-mail de teste enviado',
  fatura_reenviada: 'Fatura reenviada',
  fatura_prorrogar_pedida: 'Prorrogação de fatura pedida',
  fatura_cancelar_pedida: 'Cancelamento de fatura pedido',
  fatura_receber_dinheiro_pedida: 'Recebimento em dinheiro pedido',
  fatura_estornar_pedida: 'Estorno de fatura pedido',
  faturas_exportadas: 'Faturas exportadas',
  nota_criada: 'Nota criada',
  plano_criado: 'Plano criado',
  preco_cliente: 'Preço do cliente definido',
  preco_cliente_revogado: 'Preço do cliente revogado',
  superadmin_promovido: 'Superadmin promovido',
  superadmin_removido: 'Superadmin removido',
  usuario_reenviar_confirmacao: 'Confirmação de e-mail reenviada',
  usuario_enviar_recuperacao: 'Recuperação de senha enviada',
  usuario_encerrar_sessoes: 'Sessões encerradas',
  usuario_bloquear: 'Usuário bloqueado',
  usuario_desbloquear: 'Usuário desbloqueado',
  job_reprocessado: 'Job reprocessado',
  situacao: 'Situação da assinatura mudou',
  contratada: 'Assinatura contratada',
  cancelada_no_asaas: 'Assinatura cancelada no Asaas',
  leitura: 'Acesso de suporte usado',
};

const SITUACAO_NO_EMAIL: Record<string, string> = {
  suspensa: 'Assinatura suspensa',
  inadimplente: 'Acesso limitado',
  cancelada: 'Assinatura cancelada',
};

/** Texto com a primeira letra maiúscula e sem `_`, para códigos ainda sem rótulo. */
const humanizar = (codigo: string) => {
  const t = codigo.replace(/_/g, ' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
};

export function rotuloEmail(tipo: string): string {
  if (ROTULO_EMAIL[tipo]) return ROTULO_EMAIL[tipo];
  const teste = tipo.match(/^teste_(.+)$/);
  if (teste) return `Teste: ${rotuloEmail(teste[1]!)}`;
  const alerta = tipo.match(/^alerta_(.+)$/);
  if (alerta) return `Alerta: ${humanizar(alerta[1]!).toLowerCase()}`;
  const situacao = tipo.match(/^situacao_(.+)$/);
  if (situacao) return SITUACAO_NO_EMAIL[situacao[1]!] ?? 'Acesso restabelecido';
  return humanizar(tipo);
}

/** Rótulo da ação; códigos de outros módulos (ex.: `convite.aceito`) ficam como estão. */
export function rotuloAcao(acao: string): string {
  const m = acao.match(/^(super|saas|suporte)\.(.+)$/);
  return (m && ROTULO_ACAO[m[2]!]) ?? (m ? humanizar(m[2]!) : acao);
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
