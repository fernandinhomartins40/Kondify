/** /super: painel da plataforma (só no site, PRD §5.6). */
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { STATUS_ASSINATURA_SAAS, formatarDia, type StatusAssinaturaSaas } from '@kondify/shared';
import { SuperPilotoEntrada, SuperStatusEntrada } from '@kondify/shared/api';
import { chamar } from '../api/cliente';
import { limparDadosDeCondominio } from '../api/consultas';
import { definirCondominioAtivo, useCondominioArmazenado } from '../api/estado';
import type { RespostaDe } from '../api/tipos';
import { validar } from '../app/formulario';
import { Cobrancas } from '../gestao/financeiro/Cobrancas';
import { ContasPagar } from '../gestao/financeiro/ContasPagar';
import { Lancamentos } from '../gestao/financeiro/Lancamentos';
import { Painel } from '../gestao/painel/Painel';
import {
  BotaoConfirmar,
  Conteudo,
  Lista,
  formatarDataHora,
  useAcao,
  useConsulta,
  usePaginada,
} from '../gestao/painel/comum';
import s from '../gestao/painel/Comum.module.css';
import { Aviso, Botao, Campo, Cartao, Seletor, Tabela } from '../ui';
import { ROTULO_SITUACAO } from './Assinatura';

type Condominio = RespostaDe<'superCondominio'>;
type Job = RespostaDe<'superJobs'>['itens'][number];
type Registro = RespostaDe<'superAuditoria'>['itens'][number];

const OPCOES_SITUACAO = STATUS_ASSINATURA_SAAS.map((valor) => ({
  valor,
  rotulo: ROTULO_SITUACAO[valor],
}));
const lerSituacao = (v: string) => STATUS_ASSINATURA_SAAS.find((x) => x === v);

export function SuperCondominios() {
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState('');
  const [status, setStatus] = useState<StatusAssinaturaSaas | undefined>();
  const condominios = usePaginada<Condominio>(
    ['superCondominios', filtro, status],
    (cursor, signal) =>
      chamar('superCondominios', {
        signal,
        query: { cursor, busca: filtro || undefined, status },
      }),
  );
  return (
    <div className={s.pilha}>
      <h1>Condomínios</h1>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setFiltro(busca.trim());
        }}
      >
        <div className={s.grade}>
          <Campo
            rotulo="Nome ou CNPJ"
            opcional
            maxLength={100}
            valor={busca}
            onValor={setBusca}
            ajuda="O CNPJ precisa estar completo."
          />
          <Seletor
            rotulo="Situação"
            vazio="Todas"
            valor={status ?? ''}
            opcoes={OPCOES_SITUACAO}
            onValor={(v) => setStatus(lerSituacao(v))}
          />
        </div>
        <Botao type="submit">Buscar</Botao>
      </form>
      <Lista consulta={condominios}>
        {(itens) => (
          <Tabela
            legenda="Condomínios"
            legendaOculta
            linhas={itens}
            chaveLinha={(c) => c.id}
            colunas={[
              {
                chave: 'nomeFantasia',
                titulo: 'Nome',
                render: (c) => <Link to={`/super/condominios/${c.id}`}>{c.nomeFantasia}</Link>,
              },
              { chave: 'cnpj', titulo: 'CNPJ' },
              {
                chave: 'statusAssinatura',
                titulo: 'Situação',
                render: (c) => ROTULO_SITUACAO[c.statusAssinatura],
              },
              { chave: 'unidades', titulo: 'Unidades' },
              { chave: 'membrosAtivos', titulo: 'Membros' },
            ]}
          />
        )}
      </Lista>
    </div>
  );
}

export function SuperCondominio() {
  const { id = '' } = useParams();
  const condominio = useConsulta(['superCondominio', id], (signal) =>
    chamar('superCondominio', { params: { id }, signal }),
  );
  return (
    <div className={s.pilha}>
      <Link to="/super">Voltar aos condomínios</Link>
      <Conteudo consulta={condominio}>
        {(c) => (
          <>
            <h1>{c.nomeFantasia}</h1>
            <Cartao titulo="Resumo">
              <p>CNPJ: {c.cnpj}</p>
              <p>Situação: {ROTULO_SITUACAO[c.statusAssinatura]}</p>
              <p>Piloto: {c.pilotoAte ? `até ${formatarDia(c.pilotoAte)}` : 'sem prazo'}</p>
              <p>
                {c.unidades} unidades e {c.membrosAtivos} membros, desde{' '}
                {formatarDataHora(c.criadoEm)}
              </p>
            </Cartao>
            {/* A chave recria os formulários com os dados novos depois de gravar. */}
            <Situacao key={`${c.statusAssinatura}:${c.pilotoAte}`} condominio={c} />
            <Cartao titulo="Dados do condomínio">
              <p>
                Só abrem com um acesso de suporte concedido pelo síndico e ainda válido. Cada
                leitura fica na auditoria dele.
              </p>
              <Link to={`/super/condominios/${c.id}/suporte`}>Abrir com acesso de suporte</Link>
            </Cartao>
          </>
        )}
      </Conteudo>
    </div>
  );
}

function Situacao({ condominio: c }: { condominio: Condominio }) {
  const params = { id: c.id };
  const [pilotoAte, setPilotoAte] = useState(c.pilotoAte ?? '');
  const [status, setStatus] = useState<string>(c.statusAssinatura);
  const [motivo, setMotivo] = useState('');
  const { enviando, campos, setCampos, executar, aviso } = useAcao(
    'superCondominio',
    'superCondominios',
  );

  function salvarPiloto(e: FormEvent) {
    e.preventDefault();
    const v = validar(SuperPilotoEntrada, { pilotoAte: pilotoAte || null });
    if (!v.ok) return setCampos(v.campos);
    void executar(() => chamar('superPiloto', { params, corpo: v.dados }), 'Piloto salvo.');
  }
  function salvarSituacao(e: FormEvent) {
    e.preventDefault();
    const v = validar(SuperStatusEntrada, { status, motivo });
    if (!v.ok) return setCampos(v.campos);
    void executar(() => chamar('superStatus', { params, corpo: v.dados }), 'Situação alterada.');
  }

  return (
    <Cartao titulo="Assinatura">
      <div className={s.pilha}>
        {aviso}
        <form onSubmit={salvarPiloto} noValidate>
          <Campo
            rotulo="Piloto até"
            type="date"
            opcional
            ajuda="Sem data, o piloto não tem prazo. Não há cobrança durante o piloto."
            valor={pilotoAte}
            onValor={setPilotoAte}
            erro={campos.pilotoAte}
          />
          <Botao type="submit" variante="secundario" carregando={enviando}>
            Salvar piloto
          </Botao>
        </form>
        <form onSubmit={salvarSituacao} noValidate>
          {status === 'cancelada' ? (
            <Aviso tipo="alerta">
              Cancelar também remove a assinatura e as cobranças em aberto no Asaas.
            </Aviso>
          ) : null}
          <Seletor
            rotulo="Nova situação"
            valor={status}
            opcoes={OPCOES_SITUACAO}
            onValor={setStatus}
            ajuda="Se o vencimento já passou do prazo, a situação volta a piorar em até 1 hora."
          />
          <Campo
            rotulo="Motivo"
            maxLength={500}
            valor={motivo}
            onValor={setMotivo}
            erro={campos.motivo}
          />
          <Botao
            type="submit"
            variante={status === 'cancelada' ? 'perigo' : 'secundario'}
            carregando={enviando}
          >
            Mudar situação
          </Botao>
        </form>
      </div>
    </Cartao>
  );
}

const ABAS = {
  painel: { rotulo: 'Painel', tela: <Painel /> },
  cobrancas: { rotulo: 'Cobranças', tela: <Cobrancas /> },
  receitas: { rotulo: 'Receitas', tela: <Lancamentos tipo="receita" /> },
  despesas: { rotulo: 'Despesas', tela: <Lancamentos tipo="despesa" /> },
  contas: { rotulo: 'Contas a pagar', tela: <ContasPagar /> },
};

/** As telas da gestão, só para leitura: a API confere o acesso e recusa qualquer escrita. */
export function SuperSuporte() {
  const { id = '' } = useParams();
  const ativo = useCondominioArmazenado();
  const cliente = useQueryClient();
  const [aba, setAba] = useState<keyof typeof ABAS>('painel');
  useEffect(() => {
    limparDadosDeCondominio(cliente);
    definirCondominioAtivo(id);
    // Ao sair, nada do condomínio fica no aparelho.
    return () => {
      definirCondominioAtivo(null);
      limparDadosDeCondominio(cliente);
    };
  }, [id, cliente]);

  return (
    <div className={s.pilha}>
      <Link to={`/super/condominios/${id}`}>Encerrar a visita</Link>
      <Aviso tipo="alerta">
        Visita de suporte, só para leitura. Cada consulta fica na auditoria do condomínio.
      </Aviso>
      <div className={s.linha}>
        {(Object.keys(ABAS) as (keyof typeof ABAS)[]).map((chave) => (
          <Botao
            key={chave}
            tamanho="pequeno"
            variante={chave === aba ? 'primario' : 'secundario'}
            aria-pressed={chave === aba}
            onClick={() => setAba(chave)}
          >
            {ABAS[chave].rotulo}
          </Botao>
        ))}
      </div>
      {ativo === id ? <div key={aba}>{ABAS[aba].tela}</div> : null}
    </div>
  );
}

export function SuperMetricas() {
  const metricas = useConsulta(['superMetricas'], (signal) => chamar('superMetricas', { signal }));
  return (
    <div className={s.pilha}>
      <h1>Métricas de uso</h1>
      <Conteudo consulta={metricas}>
        {(m) => (
          <div className={s.grade}>
            {[
              ['Condomínios em piloto ou ativos', m.condominiosAtivos],
              ['Unidades deles', m.unidadesAtivas],
              ['Moradores que entraram nos últimos 7 dias', m.moradoresAtivosSemana],
              ['Cobranças emitidas no mês', m.cobrancasEmitidasMes],
              ['Cobranças pagas no mês', m.cobrancasPagasMes],
            ].map(([rotulo, valor]) => (
              <Cartao key={rotulo} titulo={rotulo}>
                <p className={s.valor}>{valor}</p>
              </Cartao>
            ))}
          </div>
        )}
      </Conteudo>
    </div>
  );
}

const ROTULO_JOB = {
  pendente: 'Na fila',
  executando: 'Em execução',
  falhou: 'Falhou, vai repetir',
  morto: 'Falhou de vez',
  concluido: 'Concluídos',
};

export function SuperSaude() {
  const saude = useConsulta(['superSaude'], (signal) => chamar('superSaude', { signal }));
  const jobs = usePaginada<Job>(['superJobs'], (cursor, signal) =>
    chamar('superJobs', { signal, query: { cursor } }),
  );
  return (
    <div className={s.pilha}>
      <h1>Saúde do sistema</h1>
      <Conteudo consulta={saude}>
        {(x) => (
          <>
            <Aviso tipo={x.backupAtrasado ? 'erro' : 'sucesso'}>
              {x.ultimoBackup
                ? `Último backup: ${formatarDataHora(x.ultimoBackup)}.`
                : 'Não há registro de backup concluído.'}
              {x.backupAtrasado ? ' Verifique o worker e a pasta de backups.' : ''}
            </Aviso>
            <p>Versão: {x.versao}</p>
            <p>Conexões bancárias com erro: {x.conexoesComErro}</p>
            <Cartao titulo="Fila">
              <ul>
                {(Object.keys(ROTULO_JOB) as (keyof typeof ROTULO_JOB)[]).map((k) => (
                  <li key={k}>
                    {ROTULO_JOB[k]}: {x.fila[k] ?? 0}
                  </li>
                ))}
              </ul>
            </Cartao>
            <Tabela
              legenda="Erros por rota desde que a API subiu"
              linhas={x.errosPorRota}
              chaveLinha={(e) => e.rota}
              colunas={[
                { chave: 'rota', titulo: 'Rota' },
                { chave: 'erros', titulo: 'Erros' },
              ]}
            />
          </>
        )}
      </Conteudo>
      <Lista consulta={jobs}>
        {(itens) => (
          <Tabela
            legenda="Jobs que falharam de vez"
            linhas={itens}
            chaveLinha={(j) => j.id}
            colunas={[
              { chave: 'tipo', titulo: 'Tipo' },
              { chave: 'ultimoErro', titulo: 'Último erro' },
              { chave: 'tentativas', titulo: 'Tentativas' },
              {
                chave: 'executarEm',
                titulo: 'Agendado para',
                render: (j) => formatarDataHora(j.executarEm),
              },
              {
                chave: 'acoes',
                titulo: 'Ações',
                render: (j) => (
                  <BotaoConfirmar
                    rotulo="Reprocessar"
                    titulo="Reprocessar este job?"
                    texto="Ele volta para a fila com os mesmos dados."
                    sucesso="Job na fila."
                    atualizar={['superJobs', 'superSaude']}
                    acao={() => chamar('superJobReprocessar', { params: { id: j.id } })}
                  />
                ),
              },
            ]}
          />
        )}
      </Lista>
    </div>
  );
}

export function SuperAuditoria() {
  const trilha = usePaginada<Registro>(['superAuditoria'], (cursor, signal) =>
    chamar('superAuditoria', { signal, query: { cursor } }),
  );
  return (
    <div className={s.pilha}>
      <h1>Auditoria da plataforma</h1>
      <p>A auditoria de cada condomínio é só dele.</p>
      <Lista consulta={trilha}>
        {(itens) => (
          <Tabela
            legenda="Registros da plataforma"
            legendaOculta
            linhas={itens}
            chaveLinha={(i) => i.id}
            colunas={[
              { chave: 'em', titulo: 'Quando', render: (i) => formatarDataHora(i.em) },
              { chave: 'quem', titulo: 'Quem', render: (i) => i.usuarioNome ?? 'Sistema' },
              { chave: 'acao', titulo: 'Ação' },
              { chave: 'entidadeId', titulo: 'Registro' },
              {
                chave: 'depois',
                titulo: 'Detalhes',
                render: (i) => (i.depois ? JSON.stringify(i.depois) : ''),
              },
            ]}
          />
        )}
      </Lista>
    </div>
  );
}

export function SuperAcessos() {
  const acessos = useConsulta(['superAcessos'], (signal) =>
    chamar('superAcessosSuporte', { signal }),
  );
  return (
    <div className={s.pilha}>
      <h1>Acessos de suporte</h1>
      <p>Só o síndico concede e revoga. Para abrir, escolha o condomínio na lista.</p>
      <Conteudo consulta={acessos}>
        {(a) => (
          <Tabela
            legenda="Acessos válidos"
            linhas={a.itens}
            chaveLinha={(i) => i.id}
            colunas={[
              { chave: 'condominioNome', titulo: 'Condomínio' },
              { chave: 'motivo', titulo: 'Motivo' },
              {
                chave: 'expiraEm',
                titulo: 'Válido até',
                render: (i) => formatarDataHora(i.expiraEm),
              },
            ]}
          />
        )}
      </Conteudo>
    </div>
  );
}
