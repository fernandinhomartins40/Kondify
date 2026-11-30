/** /gestao/cotacoes: pedidos, convites, comparação, aprovação e contratação (PRD §10.8). */
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { GESTAO, LEITURA_AUDITORIA, OPERACAO, formatarDia, formatarReais } from '@kondify/shared';
import { Uuid } from '@kondify/shared/api';
import { chamar } from '../../api/cliente';
import type { RespostaDe } from '../../api/tipos';
import { Aviso, Botao, Campo, Cartao, Tabela } from '../../ui';
import { Formulario, Pagina, Texto, TextoLongo, erroNoCampo } from '../comunicados/comum';
import { enviarArquivo } from '../financeiro/arquivos';
import { Acao, Acoes, Consultar, gravar, useDados, usePode } from '../financeiro/comum';
import { Lista, usePaginada } from '../painel/comum';

type Cotacao = RespostaDe<'cotacaoObter'>;

const STATUS: Record<Cotacao['status'], string> = {
  rascunho: 'Rascunho',
  aberta: 'Recebendo propostas',
  encerrada: 'Encerrada',
  aguardando_aprovacao: 'Aguardando aprovação',
  aprovada: 'Aprovada',
  contratada: 'Contratada',
  cancelada: 'Cancelada',
};
const STATUS_CONVITE: Record<Cotacao['convites'][number]['status'], string> = {
  enviado: 'Enviado',
  visualizado: 'Visto',
  respondido: 'Respondido',
  recusado: 'Recusado',
  expirado: 'Vencido',
};
const STATUS_PROPOSTA: Record<Cotacao['propostas'][number]['status'], string> = {
  enviada: 'Recebida',
  escolhida: 'Escolhida',
  recusada: 'Recusada',
};

/** Uma linha por item: "3 x Latas de tinta" ou só "Latas de tinta" (1 unidade). */
export function lerItens(texto: string): { quantidade: number; descricao: string }[] {
  return texto
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((linha) => {
      const m = /^(\d{1,6})\s*x\s+(.+)$/i.exec(linha);
      return m
        ? { quantidade: Number(m[1]), descricao: m[2]! }
        : { quantidade: 1, descricao: linha };
    });
}

function NovaCotacao({
  itemManutencaoId,
  fechar,
}: {
  itemManutencaoId: string | undefined;
  fechar: () => void;
}) {
  const [v, setV] = useState({ titulo: '', descricao: '', prazoResposta: '', itens: '' });
  const [arquivo, setArquivo] = useState<File>();
  const [anexoId, setAnexoId] = useState<string>();
  const mudar = (campo: keyof typeof v) => (valor: string) => setV({ ...v, [campo]: valor });

  async function criar() {
    if (!v.prazoResposta) throw erroNoCampo('prazoResposta', 'Informe o prazo.');
    // Se a gravação falhar, tentar de novo não envia o mesmo arquivo outra vez.
    const id = anexoId ?? (arquivo && (await enviarArquivo(arquivo)));
    setAnexoId(id);
    await chamar('cotacaoCriar', {
      corpo: {
        ...v,
        itens: lerItens(v.itens),
        anexoIds: id ? [id] : [],
        itemManutencaoId,
      },
    });
  }

  return (
    <Formulario
      titulo="Novo pedido de cotação"
      descricao={
        itemManutencaoId ? 'Este pedido fica ligado ao item da manutenção preventiva.' : undefined
      }
      sucesso="Pedido criado. Agora convide os prestadores."
      enviar={criar}
      fechar={fechar}
    >
      {(erros) => (
        <>
          <Campo
            rotulo="Título"
            maxLength={200}
            valor={v.titulo}
            onValor={mudar('titulo')}
            erro={erros.titulo}
          />
          <TextoLongo
            rotulo="Descrição"
            maxLength={10_000}
            valor={v.descricao}
            onValor={mudar('descricao')}
            erro={erros.descricao}
          />
          <TextoLongo
            rotulo="Itens, um por linha (exemplo: 3 x Latas de tinta)"
            opcional
            maxLength={10_000}
            valor={v.itens}
            onValor={mudar('itens')}
            erro={erros.itens}
          />
          <Campo
            rotulo="Prazo para resposta"
            type="date"
            valor={v.prazoResposta}
            onValor={mudar('prazoResposta')}
            erro={erros.prazoResposta}
          />
          <label>
            Anexo (opcional){' '}
            <input
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,.webp"
              onChange={(e) => {
                setArquivo(e.target.files?.[0]);
                setAnexoId(undefined);
              }}
            />
          </label>
          {erros.itemManutencaoId ? <Aviso tipo="erro">{erros.itemManutencaoId}</Aviso> : null}
        </>
      )}
    </Formulario>
  );
}

export function Cotacoes() {
  const opera = usePode()(OPERACAO);
  const [busca, setBusca] = useSearchParams();
  // "Pedir cotação" na manutenção abre esta tela com o id do item.
  const manutencao = Uuid.safeParse(busca.get('manutencao')).data;
  const [aberto, setAberto] = useState(!!manutencao);
  // A mesma primeira parte da chave das outras telas: gravar atualiza a lista.
  const cotacoes = usePaginada<Cotacao>(['financeiro', 'cotacoes'], (cursor, signal) =>
    chamar('cotacoesListar', { signal, query: { cursor } }),
  );
  function fechar() {
    setAberto(false);
    // Um pedido novo depois deste não pode herdar o item.
    if (busca.has('manutencao')) setBusca({}, { replace: true });
  }
  return (
    <Pagina
      titulo="Cotações"
      acoes={opera ? <Botao onClick={() => setAberto(true)}>Novo pedido</Botao> : null}
    >
      {opera && aberto ? <NovaCotacao itemManutencaoId={manutencao} fechar={fechar} /> : null}
      <Lista consulta={cotacoes}>
        {(itens) => (
          <Tabela
            legenda="Pedidos de cotação"
            legendaOculta
            linhas={itens}
            chaveLinha={(c) => c.id}
            colunas={[
              {
                chave: 'titulo',
                titulo: 'Pedido',
                render: (c) => <Link to={`/gestao/cotacoes/${c.id}`}>{c.titulo}</Link>,
              },
              { chave: 'prazo', titulo: 'Prazo', render: (c) => formatarDia(c.prazoResposta) },
              { chave: 'status', titulo: 'Situação', render: (c) => STATUS[c.status] },
              { chave: 'propostas', titulo: 'Propostas', render: (c) => c.propostas.length },
            ]}
          />
        )}
      </Lista>
    </Pagina>
  );
}

export function CotacaoDetalhe() {
  const { id = '' } = useParams();
  const consulta = useDados('cotacaoObter', { params: { id } });
  return (
    <>
      <Link to="/gestao/cotacoes">Voltar às cotações</Link>
      <Consultar consulta={consulta}>{(c) => <Detalhe c={c} />}</Consultar>
    </>
  );
}

function Convidar({ id }: { id: string }) {
  const prestadores = useDados('prestadoresListar', { query: { limite: 100 } });
  return (
    <Acoes>
      <Acao
        rotulo="Convidar novo prestador"
        variante="primario"
        descricao="Enviamos por e-mail um link que vale até o fim do prazo."
        campos={[
          { nome: 'nome', rotulo: 'Nome' },
          { nome: 'email', rotulo: 'E-mail' },
          { nome: 'telefone', rotulo: 'Telefone', opcional: true },
        ]}
        enviar={(novo) => gravar('cotacaoConvidar', { id })({ novo })}
        sucesso="Convite enviado."
      />
      {prestadores.data?.itens.length ? (
        <Acao
          rotulo="Convidar prestador conhecido"
          campos={[
            {
              nome: 'prestadorId',
              rotulo: 'Prestador',
              tipo: 'selecao',
              opcoes: prestadores.data.itens.map((p) => ({
                valor: p.id,
                rotulo: p.notaMedia ? `${p.nome} (nota ${p.notaMedia})` : p.nome,
              })),
            },
          ]}
          enviar={gravar('cotacaoConvidar', { id })}
          sucesso="Convite enviado."
        />
      ) : null}
    </Acoes>
  );
}

function Detalhe({ c }: { c: Cotacao }) {
  const pode = usePode();
  const params = { id: c.id };
  const escolhida = c.propostas.find((p) => p.status === 'escolhida');
  const podeEscolher =
    pode(GESTAO) && (c.status === 'aberta' || c.status === 'aguardando_aprovacao');
  return (
    <Pagina titulo={c.titulo}>
      <p>
        {STATUS[c.status]}. Respostas até {formatarDia(c.prazoResposta)}.
      </p>
      <Texto>{c.descricao}</Texto>
      {c.anexos.length ? <p>Anexos: {c.anexos.map((a) => a.nome).join(', ')}</p> : null}

      <Cartao titulo="Convites">
        {c.status === 'aberta' && pode(OPERACAO) ? <Convidar id={c.id} /> : null}
        <Tabela
          legenda="Prestadores convidados"
          legendaOculta
          linhas={c.convites}
          chaveLinha={(x) => x.id}
          vazio="Ninguém foi convidado ainda."
          colunas={[
            { chave: 'prestadorNome', titulo: 'Prestador' },
            { chave: 'status', titulo: 'Convite', render: (x) => STATUS_CONVITE[x.status] },
          ]}
        />
      </Cartao>

      <Cartao titulo="Comparação das propostas">
        <Tabela
          legenda="Propostas, da menor para a maior"
          linhas={c.propostas}
          chaveLinha={(p) => p.id}
          vazio="Nenhuma proposta ainda."
          colunas={[
            { chave: 'prestadorNome', titulo: 'Prestador' },
            { chave: 'valor', titulo: 'Valor', render: (p) => formatarReais(p.valorCentavos) },
            { chave: 'prazoDias', titulo: 'Prazo (dias)' },
            { chave: 'validade', titulo: 'Validade', render: (p) => formatarDia(p.validade) },
            { chave: 'condicoes', titulo: 'Condições' },
            { chave: 'status', titulo: 'Situação', render: (p) => STATUS_PROPOSTA[p.status] },
            {
              chave: 'acoes',
              titulo: 'Ações',
              render: (p) =>
                podeEscolher && p.status !== 'escolhida' ? (
                  <Acao
                    rotulo="Escolher"
                    titulo={`Escolher ${p.prestadorNome}?`}
                    descricao={`Proposta de ${formatarReais(p.valorCentavos)}. Ela segue para aprovação. Depois da primeira aprovação, a escolha não muda mais.`}
                    enviar={gravar('cotacaoEscolher', params, { propostaId: p.id })}
                    sucesso="Proposta enviada para aprovação."
                  />
                ) : null,
            },
          ]}
        />
      </Cartao>

      <Acoes>
        {c.status === 'aguardando_aprovacao' && escolhida && pode(LEITURA_AUDITORIA) ? (
          <Acao
            rotulo="Aprovar"
            variante="primario"
            titulo={`Aprovar ${escolhida.prestadorNome}?`}
            descricao={`Proposta de ${formatarReais(escolhida.valorCentavos)}. Acima do limite do condomínio, só o conselho aprova.`}
            campos={[{ nome: 'comentario', rotulo: 'Comentário', opcional: true }]}
            enviar={gravar('cotacaoAprovar', params)}
            sucesso="Aprovação registrada."
          />
        ) : null}
        {c.status === 'aprovada' && pode(GESTAO) ? (
          <Acao
            rotulo="Contratar"
            variante="primario"
            titulo="Gerar o contrato?"
            descricao='Criamos o contrato para assinatura e uma conta a pagar em rascunho, na categoria "Manutenção" e com vencimento no fim do prazo. Confira a conta: se algo estiver errado, cancele-a e crie outra.'
            enviar={gravar('cotacaoContratar', params)}
            sucesso="Contrato e conta a pagar criados."
          />
        ) : null}
        {pode(GESTAO) && c.status !== 'contratada' && c.status !== 'cancelada' ? (
          <Acao
            rotulo="Cancelar cotação"
            variante="perigo"
            titulo="Cancelar esta cotação?"
            descricao="Os prestadores deixam de vê-la. Não dá para desfazer."
            enviar={gravar('cotacaoCancelar', params)}
            sucesso="Cotação cancelada."
          />
        ) : null}
      </Acoes>
      {c.status === 'contratada' ? (
        <Aviso tipo="info">
          Veja o contrato em <Link to="/gestao/contratos">Contratos</Link> e a conta em{' '}
          <Link to="/gestao/financeiro/contas-a-pagar">Contas a pagar</Link>. O prestador ainda não
          consegue assinar pelo site.
        </Aviso>
      ) : null}
    </Pagina>
  );
}
