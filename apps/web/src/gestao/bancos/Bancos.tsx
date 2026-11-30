/**
 * /gestao/bancos (PRD §5.2, §8): conexões (só o síndico), remessas e retornos CNAB. Segredos salvos
 * nunca voltam da API: ao trocar a credencial, os campos secretos começam vazios.
 */
import { useId, useRef, useState, type FormEvent } from 'react';
import { GESTAO, OPERACAO, SO_SINDICO, type ProvedorBancario } from '@kondify/shared';
import { camposDoErro, mensagemDeErro } from '../../api/cliente';
import type { RespostaDe } from '../../api/tipos';
import { Aviso, Botao, Campo, Modal, Seletor, Tabela, useToast } from '../../ui';
import { enviarArquivo } from '../financeiro/arquivos';
import {
  Acao,
  Acoes,
  Baixar,
  Consultar,
  gravar,
  useAtualizar,
  useContas,
  useDados,
  usePode,
} from '../financeiro/comum';
import { BANCOS, BANCOS_DO_CNAB, ehCnab, gerarToken, lerCertificado } from './campos';
import s from './bancos.module.css';

type Conexao = RespostaDe<'conexoesListar'>['itens'][number];

const STATUS: Record<Conexao['status'], string> = {
  pendente: 'Aguardando teste',
  ativa: 'Ativa',
  erro: 'Com erro',
  desativada: 'Desativada',
};
const STATUS_REMESSA: Record<RespostaDe<'remessasListar'>['itens'][number]['status'], string> = {
  gerada: 'Gerada',
  enviada: 'Enviada',
  processada: 'Processada',
  rejeitada: 'Rejeitada',
};

const dataHora = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('pt-BR', {
        timeZone: 'America/Sao_Paulo',
        dateStyle: 'short',
        timeStyle: 'short',
      })
    : 'Nunca';
const nomeDoBanco = (c: Conexao) => {
  const cnab = BANCOS_DO_CNAB.find((b) => b.valor === c.bancoCnab);
  return `${BANCOS[c.provedor]?.nome ?? c.provedor}${cnab ? ` · ${cnab.rotulo}` : ''}`;
};

/* ------------------------------------------------------------------ conexão */

/** Nova conexão ou troca de credencial (`conexao`). Na troca, campo vazio mantém o valor salvo. */
function FormularioConexao({ conexao, fechar }: { conexao?: Conexao; fechar: () => void }) {
  const contas = useContas();
  const [provedor, setProvedor] = useState<string>(conexao?.provedor ?? '');
  const [conta, setConta] = useState('');
  const [bancoCnab, setBancoCnab] = useState<string>(conexao?.bancoCnab ?? '');
  const [ambiente, setAmbiente] = useState('');
  const [valores, setValores] = useState<Record<string, string>>({});
  const [certificados, setCertificados] = useState<File[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [erros, setErros] = useState<Record<string, string>>({});
  const [enviando, setEnviando] = useState(false);
  const emCurso = useRef(false);
  const idArquivo = useId();
  const atualizar = useAtualizar();
  const avisar = useToast();
  const banco = BANCOS[provedor as ProvedorBancario];
  const definir = (nome: string, valor: string) => setValores((v) => ({ ...v, [nome]: valor }));

  async function aoEnviar(e: FormEvent) {
    e.preventDefault();
    if (emCurso.current || !banco) return;
    emCurso.current = true;
    setEnviando(true);
    setErro(null);
    setErros({});
    try {
      const credenciais = {
        ...Object.fromEntries(Object.entries(valores).filter(([, v]) => v.trim())),
        ...(ambiente && { ambiente }),
        ...(await lerCertificado(certificados)),
      };
      const corpo = { credenciais, ...(bancoCnab && { bancoCnab }) };
      if (conexao) await gravar('conexaoAtualizar', { id: conexao.id })(corpo);
      else await gravar('conexaoCriar')({ contaFinanceiraId: conta, provedor, ...corpo });
      await atualizar();
      avisar('Credencial guardada com segurança. Agora teste a conexão.', 'sucesso');
      fechar();
    } catch (ex) {
      setErro(ex instanceof Error && !('status' in ex) ? ex.message : mensagemDeErro(ex));
      setErros(camposDoErro(ex));
      emCurso.current = false;
      setEnviando(false);
    }
  }

  return (
    <Modal
      aberto
      titulo={conexao ? `Trocar credencial: ${nomeDoBanco(conexao)}` : 'Conectar banco'}
      descricao={
        conexao
          ? 'Preencha só o que vai mudar. O que ficar em branco continua como está. Depois, teste de novo.'
          : 'A conta é do condomínio: o dinheiro nunca passa pelo Kondify. A credencial é guardada cifrada e não aparece de novo.'
      }
      onFechar={fechar}
      semFechar={enviando}
    >
      <form
        className={s.formulario}
        onSubmit={(e) => void aoEnviar(e)}
        autoComplete="off"
        noValidate
      >
        {erro ? (
          <Aviso tipo="erro">
            <p>{erro}</p>
          </Aviso>
        ) : null}
        {conexao ? null : (
          <>
            <Seletor
              rotulo="Banco ou formato"
              valor={provedor}
              onValor={(v) => {
                setProvedor(v);
                // Nada digitado para um banco pode ir para outro.
                setValores({});
                setCertificados([]);
                setBancoCnab('');
              }}
              vazio="Selecione"
              opcoes={Object.entries(BANCOS).map(([valor, b]) => ({ valor, rotulo: b.nome }))}
              erro={erros.provedor}
            />
            <Seletor
              rotulo="Conta que recebe"
              valor={conta}
              onValor={setConta}
              vazio="Selecione"
              opcoes={contas}
              erro={erros.contaFinanceiraId}
            />
          </>
        )}
        {banco && !banco.homologado ? (
          <Aviso tipo="alerta">
            <p>
              Integração a validar em homologação: ainda não foi testada com este banco. Comece pelo
              ambiente de testes dele.
            </p>
          </Aviso>
        ) : null}
        {ehCnab(provedor) ? (
          <Seletor
            rotulo="Banco da carteira"
            valor={bancoCnab}
            onValor={setBancoCnab}
            vazio="Selecione"
            opcoes={BANCOS_DO_CNAB}
            erro={erros.bancoCnab}
          />
        ) : null}
        {banco?.campos.map((c) => {
          const salvo = conexao?.camposPreenchidos.includes(c.nome);
          return (
            <div key={c.nome}>
              <Campo
                rotulo={c.rotulo}
                valor={valores[c.nome] ?? ''}
                onValor={(v) => definir(c.nome, v)}
                senha={c.segredo}
                opcional={c.opcional || salvo}
                ajuda={salvo ? 'Já preenchido. Deixe em branco para manter.' : c.ajuda}
                erro={erros[`credenciais.${c.nome}`]}
                autoComplete={c.segredo ? 'new-password' : 'off'}
              />
              {c.nome === 'tokenWebhook' ? (
                <Botao
                  type="button"
                  tamanho="pequeno"
                  variante="fantasma"
                  onClick={() => definir(c.nome, gerarToken())}
                >
                  Gerar token
                </Botao>
              ) : null}
            </div>
          );
        })}
        {valores.tokenWebhook ? (
          <p>
            Copie o token agora (use “Mostrar senha”). No banco, cadastre o endereço de aviso desta
            conexão com <code>?token=</code> e o token no final.
          </p>
        ) : null}
        {banco?.certificado ? (
          <>
            <div>
              <label htmlFor={idArquivo}>
                Certificado e chave (PEM, PFX ou P12)
                {banco.certificado === 'opcional' || conexao ? ' (opcional)' : ''}
              </label>
              <input
                id={idArquivo}
                type="file"
                multiple
                accept=".pem,.crt,.cer,.key,.pfx,.p12"
                onChange={(e) => setCertificados([...(e.target.files ?? [])])}
              />
            </div>
            <Campo
              rotulo="Senha do certificado"
              valor={valores.senhaCertificado ?? ''}
              onValor={(v) => definir('senhaCertificado', v)}
              senha
              opcional
              erro={erros['credenciais.certificado']}
              autoComplete="new-password"
            />
          </>
        ) : null}
        {banco && !ehCnab(provedor) && provedor !== 'simulado' ? (
          <Seletor
            rotulo="Ambiente do banco"
            valor={ambiente}
            onValor={setAmbiente}
            vazio={conexao ? 'Manter o atual' : 'Produção'}
            opcoes={[
              ...(conexao ? [{ valor: 'producao', rotulo: 'Produção' }] : []),
              { valor: 'homologacao', rotulo: 'Homologação (testes)' },
            ]}
            erro={erros['credenciais.ambiente']}
          />
        ) : null}
        <Botao type="submit" carregando={enviando} disabled={!banco || (!conexao && !conta)}>
          Salvar
        </Botao>
      </form>
    </Modal>
  );
}

function Conexoes({ conexoes }: { conexoes: Conexao[] }) {
  const [aberta, setAberta] = useState<Conexao | 'nova' | null>(null);
  return (
    <section>
      <h2>Conexões</h2>
      <Acoes>
        <Botao onClick={() => setAberta('nova')}>Conectar banco</Botao>
      </Acoes>
      <Tabela
        legenda="Conexões bancárias"
        linhas={conexoes}
        chaveLinha={(c) => c.id}
        vazio="Nenhum banco conectado. As cobranças saem sem boleto."
        colunas={[
          {
            chave: 'banco',
            titulo: 'Banco',
            render: (c) => (
              <>
                {nomeDoBanco(c)}
                {BANCOS[c.provedor]?.homologado ? null : (
                  <small className={s.detalhe}>A validar em homologação</small>
                )}
              </>
            ),
          },
          {
            chave: 'status',
            titulo: 'Situação',
            render: (c) => (
              <>
                {STATUS[c.status]}
                {c.ultimoErro ? <small className={s.detalhe}>{c.ultimoErro}</small> : null}
              </>
            ),
          },
          { chave: 'teste', titulo: 'Último teste', render: (c) => dataHora(c.ultimoTeste) },
          {
            chave: 'webhook',
            titulo: 'Endereço de aviso',
            render: (c) =>
              c.urlWebhook ? <code className={s.endereco}>{c.urlWebhook}</code> : '-',
          },
          {
            chave: 'acoes',
            titulo: 'Ações',
            render: (c) => (
              <Acoes>
                <Acao
                  rotulo="Testar"
                  titulo={`Testar ${nomeDoBanco(c)}?`}
                  enviar={(v) => gravar('conexaoTestar', { id: c.id })(v)}
                  sucesso={(r) => (r.ok ? r.mensagem : { atencao: r.mensagem })}
                />
                <Botao tamanho="pequeno" variante="secundario" onClick={() => setAberta(c)}>
                  Trocar credencial
                </Botao>
                <Acao
                  rotulo="Remover"
                  variante="perigo"
                  titulo={`Remover ${nomeDoBanco(c)}?`}
                  descricao="A credencial é apagada. Não dá para remover uma conexão com boletos ativos."
                  enviar={gravar('conexaoRemover', { id: c.id })}
                  sucesso="Conexão removida e credencial apagada."
                />
              </Acoes>
            ),
          },
        ]}
      />
      {aberta ? (
        <FormularioConexao
          conexao={aberta === 'nova' ? undefined : aberta}
          fechar={() => setAberta(null)}
        />
      ) : null}
    </section>
  );
}

/* --------------------------------------------------------------------- CNAB */

function EnviarRetorno({ opcoes }: { opcoes: { valor: string; rotulo: string }[] }) {
  const [aberto, setAberto] = useState(false);
  const [conexaoId, setConexaoId] = useState('');
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const emCurso = useRef(false);
  const id = useId();
  const atualizar = useAtualizar();
  const avisar = useToast();

  async function aoEnviar(e: FormEvent) {
    e.preventDefault();
    if (emCurso.current || !arquivo || !conexaoId) return;
    emCurso.current = true;
    setEnviando(true);
    setErro(null);
    try {
      // shortcut: o upload só aceita texto com nome .csv; tirar quando ele aceitar .ret.
      const arquivoId = await enviarArquivo(new File([arquivo], `${arquivo.name}.csv`));
      const r = await gravar('retornoEnviar')({ conexaoId, arquivoId });
      avisar(
        `${r.eventos} ocorrências novas: ${r.baixas} baixas e ${r.pendencias} pendências.`,
        'sucesso',
      );
      await atualizar();
      setAberto(false);
      setArquivo(null);
    } catch (ex) {
      setErro(mensagemDeErro(ex));
    } finally {
      emCurso.current = false;
      setEnviando(false);
    }
  }

  return (
    <>
      <Botao variante="secundario" onClick={() => setAberto(true)} disabled={!opcoes.length}>
        Importar retorno
      </Botao>
      <Modal
        aberto={aberto}
        titulo="Importar retorno CNAB"
        descricao="Cada pagamento é conferido com o valor devido. As diferenças vão para a conciliação, e importar o mesmo arquivo de novo não muda nada."
        onFechar={() => setAberto(false)}
        semFechar={enviando}
      >
        <form className={s.formulario} onSubmit={(e) => void aoEnviar(e)}>
          {erro ? (
            <Aviso tipo="erro">
              <p>{erro}</p>
            </Aviso>
          ) : null}
          <Seletor
            rotulo="Conexão"
            valor={conexaoId}
            onValor={setConexaoId}
            vazio="Selecione"
            opcoes={opcoes}
          />
          <div>
            <label htmlFor={id}>Arquivo de retorno</label>
            <input
              id={id}
              type="file"
              accept=".ret,.txt,.crt"
              onChange={(e) => setArquivo(e.target.files?.[0] ?? null)}
            />
          </div>
          <Botao type="submit" carregando={enviando} disabled={!arquivo || !conexaoId}>
            Importar
          </Botao>
        </form>
      </Modal>
    </>
  );
}

function Cnab({ conexoes }: { conexoes: Conexao[] }) {
  // shortcut: só as 100 mais recentes; paginar quando alguém precisar das anteriores.
  const query = { query: { limite: 100 } };
  const remessas = useDados('remessasListar', query);
  const retornos = useDados('retornosListar', query);
  const doSindico = conexoes
    .filter((c) => ehCnab(c.provedor))
    .map((c) => ({ valor: c.id, rotulo: nomeDoBanco(c) }));
  // Quem não vê as conexões escolhe pela última remessa de cada uma.
  const porRemessa = new Map<string, string>();
  for (const r of remessas.data?.itens ?? [])
    if (!porRemessa.has(r.conexaoId)) porRemessa.set(r.conexaoId, `A mesma de ${r.nomeArquivo}`);
  const opcoes = doSindico.length
    ? doSindico
    : [...porRemessa].map(([valor, rotulo]) => ({ valor, rotulo }));

  return (
    <section>
      <h2>Remessas e retornos CNAB</h2>
      <p>
        A remessa sai sozinha quando há boletos novos ou cancelados. Baixe o arquivo, envie ao banco
        uma única vez e depois importe o retorno. O arquivo tem dados pessoais dos pagadores: não
        compartilhe.
      </p>
      <Acoes>
        <EnviarRetorno opcoes={opcoes} />
      </Acoes>
      <Consultar consulta={remessas}>
        {({ itens }) => (
          <Tabela
            legenda="Remessas"
            linhas={itens}
            chaveLinha={(r) => r.id}
            vazio="Nenhuma remessa gerada."
            colunas={[
              { chave: 'nomeArquivo', titulo: 'Arquivo' },
              { chave: 'quantidade', titulo: 'Boletos', alinhamento: 'direita' },
              { chave: 'status', titulo: 'Situação', render: (r) => STATUS_REMESSA[r.status] },
              { chave: 'criadoEm', titulo: 'Gerada em', render: (r) => dataHora(r.criadoEm) },
              {
                chave: 'acao',
                titulo: 'Ação',
                render: (r) => (
                  <Baixar rota="remessaBaixar" params={{ id: r.id }} nome={r.nomeArquivo}>
                    Baixar
                  </Baixar>
                ),
              },
            ]}
          />
        )}
      </Consultar>
      <Consultar consulta={retornos}>
        {({ itens }) => (
          <Tabela
            legenda="Retornos"
            linhas={itens}
            chaveLinha={(r) => r.id}
            vazio="Nenhum retorno importado."
            colunas={[
              { chave: 'nomeArquivo', titulo: 'Arquivo' },
              { chave: 'eventos', titulo: 'Ocorrências', alinhamento: 'direita' },
              { chave: 'baixas', titulo: 'Baixas', alinhamento: 'direita' },
              { chave: 'pendencias', titulo: 'Pendências', alinhamento: 'direita' },
              { chave: 'criadoEm', titulo: 'Importado em', render: (r) => dataHora(r.criadoEm) },
            ]}
          />
        )}
      </Consultar>
    </section>
  );
}

/** Documentos para abrir a conta ou atualizar o representante (PRD §8.6). */
function Documentos() {
  const consulta = useDados('bancosDocumentos');
  return (
    <section>
      <h2>Documentos para o banco</h2>
      <p>Confirme com o gerente se o banco pede algo a mais.</p>
      <Consultar consulta={consulta}>
        {({ itens }) => (
          <>
            {itens.map((b) => (
              <details key={b.banco}>
                <summary>{b.banco}</summary>
                <ul>
                  {b.documentos.map((d) => (
                    <li key={d}>{d}</li>
                  ))}
                </ul>
              </details>
            ))}
          </>
        )}
      </Consultar>
    </section>
  );
}

export function Bancos() {
  const pode = usePode();
  const sindico = pode(SO_SINDICO);
  const conexoes = useDados('conexoesListar', {}, sindico);
  return (
    <>
      <h1>Bancos</h1>
      <div className={s.pagina}>
        {sindico ? (
          <Consultar consulta={conexoes}>{({ itens }) => <Conexoes conexoes={itens} />}</Consultar>
        ) : (
          <Aviso tipo="info">
            <p>Só o síndico vê e altera as conexões bancárias.</p>
          </Aviso>
        )}
        {pode(OPERACAO) ? <Cnab conexoes={conexoes.data?.itens ?? []} /> : null}
        {pode(GESTAO) ? <Documentos /> : null}
      </div>
    </>
  );
}
