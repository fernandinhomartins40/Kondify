/** Área do prestador (/p): cotações recebidas, proposta e contratos (PRD §5.5). */
import { Link, useParams } from 'react-router-dom';
import { formatarDia, formatarReais } from '@kondify/shared';
import { chamar } from '../api/cliente';
import type { RespostaDe } from '../api/tipos';
import { Pagina, Texto } from '../gestao/comunicados/comum';
import { Acao, Consultar, gravar, hoje, useDados } from '../gestao/financeiro/comum';
import { Lista, usePaginada } from '../gestao/painel/comum';
import { Aviso, Cartao, Tabela } from '../ui';

type Cotacao = RespostaDe<'pCotacao'>;
type Contrato = RespostaDe<'pContratos'>['itens'][number];

const STATUS_PROPOSTA: Record<NonNullable<Cotacao['minhaProposta']>['status'], string> = {
  enviada: 'Enviada',
  escolhida: 'Contratada',
  recusada: 'Não foi escolhida',
};
const STATUS_CONTRATO: Record<Contrato['status'], string> = {
  aguardando_assinatura: 'Aguardando assinatura',
  vigente: 'Vigente',
  encerrado: 'Encerrado',
  cancelado: 'Cancelado',
};

export function CotacoesRecebidas() {
  const cotacoes = usePaginada<Cotacao>(['financeiro', 'pCotacoes'], (cursor, signal) =>
    chamar('pCotacoes', { signal, query: { cursor } }),
  );
  return (
    <Pagina titulo="Cotações">
      <Lista consulta={cotacoes}>
        {(itens) => (
          <Tabela
            legenda="Cotações recebidas"
            legendaOculta
            linhas={itens}
            chaveLinha={(c) => c.id}
            colunas={[
              {
                chave: 'titulo',
                titulo: 'Pedido',
                render: (c) => <Link to={`/p/cotacoes/${c.id}`}>{c.titulo}</Link>,
              },
              { chave: 'condominioNome', titulo: 'Condomínio' },
              { chave: 'prazo', titulo: 'Prazo', render: (c) => formatarDia(c.prazoResposta) },
              {
                chave: 'proposta',
                titulo: 'Sua proposta',
                render: (c) =>
                  c.minhaProposta
                    ? `${formatarReais(c.minhaProposta.valorCentavos)} (${STATUS_PROPOSTA[c.minhaProposta.status]})`
                    : 'Não enviada',
              },
            ]}
          />
        )}
      </Lista>
    </Pagina>
  );
}

export function CotacaoRecebida() {
  const { id = '' } = useParams();
  const consulta = useDados('pCotacao', { params: { id } });
  return (
    <>
      <Link to="/p">Voltar às cotações</Link>
      <Consultar consulta={consulta}>{(c) => <Detalhe c={c} />}</Consultar>
    </>
  );
}

function Detalhe({ c }: { c: Cotacao }) {
  const p = c.minhaProposta;
  const noPrazo = c.prazoResposta >= hoje();
  return (
    <Pagina titulo={c.titulo}>
      <p>
        {c.condominioNome}. Responda até {formatarDia(c.prazoResposta)}.
      </p>
      <Texto>{c.descricao}</Texto>
      {c.anexos.length ? (
        <Aviso tipo="info">
          Este pedido tem anexos ({c.anexos.map((a) => a.nome).join(', ')}). O download ainda não
          está disponível aqui: peça os arquivos ao condomínio.
        </Aviso>
      ) : null}
      <Cartao titulo="Sua proposta">
        <p>
          {p
            ? `${formatarReais(p.valorCentavos)}: ${STATUS_PROPOSTA[p.status]}`
            : 'Você ainda não enviou uma proposta.'}
        </p>
        {noPrazo && (!p || p.status === 'enviada') ? (
          <Acao
            rotulo={p ? 'Alterar proposta' : 'Enviar proposta'}
            variante="primario"
            descricao="Só o condomínio vê sua proposta. Você pode mudá-la até o prazo, enquanto ele não escolher uma."
            campos={[
              { nome: 'valorCentavos', rotulo: 'Valor total', tipo: 'dinheiro' },
              { nome: 'prazoDias', rotulo: 'Prazo do serviço, em dias', tipo: 'inteiro' },
              { nome: 'validade', rotulo: 'Proposta válida até', tipo: 'dia' },
              { nome: 'condicoes', rotulo: 'Condições', opcional: true },
            ]}
            enviar={gravar('pPropostaEnviar', undefined, { cotacaoId: c.id })}
            sucesso="Proposta enviada."
          />
        ) : null}
      </Cartao>
    </Pagina>
  );
}

export function ContratosDoPrestador() {
  const consulta = useDados('pContratos');
  return (
    <Pagina titulo="Contratos">
      <Consultar consulta={consulta}>
        {({ itens }) => (
          <>
            {itens.some((c) => c.status === 'aguardando_assinatura') ? (
              <Aviso tipo="info">
                Ainda não dá para ler nem assinar o contrato por aqui. Combine a assinatura com o
                condomínio.
              </Aviso>
            ) : null}
            <Tabela
              legenda="Seus contratos"
              legendaOculta
              linhas={itens}
              chaveLinha={(c) => c.id}
              colunas={[
                { chave: 'titulo', titulo: 'Contrato' },
                { chave: 'inicio', titulo: 'Início', render: (c) => formatarDia(c.inicio) },
                { chave: 'fim', titulo: 'Fim', render: (c) => (c.fim ? formatarDia(c.fim) : '') },
                {
                  chave: 'status',
                  titulo: 'Situação',
                  render: (c) => STATUS_CONTRATO[c.status],
                },
              ]}
            />
          </>
        )}
      </Consultar>
    </Pagina>
  );
}
