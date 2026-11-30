/** /gestao/importacao: modelo, pré-visualização com erros por linha e confirmação (PRD §6.3). */
import { GESTAO, type TIPOS_IMPORTACAO } from '@kondify/shared';
import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { chamar } from '../../api/cliente';
import type { RespostaDe } from '../../api/tipos';
import { Aviso, Botao, Cartao, Seletor, Tabela } from '../../ui';
import { useAcao, usePode } from '../painel/comum';
import s from '../painel/Comum.module.css';
import { baixarModelo, enviarArquivo } from './arquivos';

type Tipo = (typeof TIPOS_IMPORTACAO)[number];
type Previa = RespostaDe<'importacaoPreview'>;

const TIPOS: Record<Tipo, { rotulo: string; ajuda: string }> = {
  unidades_moradores: {
    rotulo: 'Unidades e moradores',
    ajuda:
      'Uma linha por morador (repita a unidade) ou por unidade vazia. Perfil: proprietario ou inquilino. Os convites ficam em Membros, prontos para você enviar.',
  },
  saldos_iniciais: {
    rotulo: 'Saldos iniciais por conta',
    ajuda: 'Tipo: bancaria, caixa, fundo_reserva ou fundo_especial. Saldo negativo com sinal (-).',
  },
  inadimplencia: {
    rotulo: 'Inadimplência',
    ajuda: 'Só cobranças já em atraso, com o valor original. Importe as unidades antes.',
  },
  cobrancas_abertas: {
    rotulo: 'Cobranças em aberto',
    ajuda:
      'Só cobranças a vencer. Com nosso número, o boleto atual continua valendo e não é registrado de novo.',
  },
  fornecedores: { rotulo: 'Fornecedores', ajuda: 'O documento é o CPF ou o CNPJ.' },
  plano_contas: {
    rotulo: 'Plano de contas',
    ajuda: 'Natureza: receita ou despesa. A conta superior precisa existir (1 antes de 1.1).',
  },
};

const ROTULO_GRAVADO: Record<string, string> = {
  blocos: 'blocos',
  unidades: 'unidades',
  convites: 'convites prontos para enviar',
  contas: 'contas',
  lancamentos: 'lançamentos',
  cobrancas: 'cobranças',
  fornecedores: 'fornecedores',
};

export function Importacao() {
  const pode = usePode(GESTAO);
  const idArquivo = useId();
  const [tipo, setTipo] = useState<Tipo>('unidades_moradores');
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [gravados, setGravados] = useState<Record<string, number> | null>(null);
  const baixar = useAcao();
  const analisar = useAcao();
  const confirmar = useAcao(
    'unidades',
    'blocos',
    'fracoes',
    'convites',
    'painel',
    'cobrancas',
    'fornecedores',
  );

  function recomecar() {
    setPrevia(null);
    setGravados(null);
  }

  async function prever(e: FormEvent) {
    e.preventDefault();
    if (!arquivo) return analisar.setCampos({ arquivo: 'Escolha a planilha.' });
    recomecar();
    await analisar.executar(async () => {
      if (arquivo.size > 5 * 1024 * 1024)
        return analisar.setCampos({ arquivo: 'A planilha pode ter no máximo 5 MB.' });
      const enviado = await enviarArquivo(arquivo);
      setPrevia(await chamar('importacaoPreview', { corpo: { tipo, arquivoId: enviado.id } }));
    });
  }

  if (!pode)
    return (
      <div className={s.pilha}>
        <h1>Importação</h1>
        <Aviso tipo="info">Só o síndico e o subsíndico podem importar planilhas.</Aviso>
      </div>
    );

  const colunas = [...new Set(previa?.amostra.flatMap((l) => Object.keys(l)) ?? [])];
  const erroArquivo = analisar.campos.arquivo;
  return (
    <div className={s.pilha}>
      <h1>Importação</h1>
      <Cartao titulo="1. Planilha">
        <form onSubmit={prever} noValidate>
          <Seletor
            rotulo="O que importar"
            ajuda={TIPOS[tipo].ajuda}
            valor={tipo}
            onValor={(v) => {
              setTipo(v as Tipo);
              recomecar();
            }}
            opcoes={Object.entries(TIPOS).map(([valor, t]) => ({ valor, rotulo: t.rotulo }))}
          />
          {baixar.aviso}
          <p>
            <Botao
              variante="secundario"
              tamanho="pequeno"
              carregando={baixar.enviando}
              onClick={() => void baixar.executar(() => baixarModelo(tipo))}
            >
              Baixar modelo CSV
            </Botao>
          </p>
          <p>
            <label htmlFor={idArquivo}>Planilha CSV ou XLSX (até 5 MB e 20 mil linhas)</label>
            <br />
            <input
              id={idArquivo}
              type="file"
              accept=".csv,.xlsx"
              aria-invalid={erroArquivo ? true : undefined}
              aria-describedby={erroArquivo ? `${idArquivo}-erro` : undefined}
              onChange={(e) => {
                setArquivo(e.target.files?.[0] ?? null);
                recomecar();
              }}
            />
          </p>
          {erroArquivo ? (
            <p id={`${idArquivo}-erro`} role="alert">
              {erroArquivo}
            </p>
          ) : null}
          {analisar.aviso}
          <Botao type="submit" carregando={analisar.enviando}>
            Conferir planilha
          </Botao>
        </form>
      </Cartao>

      {previa && !gravados ? (
        <Cartao titulo="2. Conferência">
          <div className={s.pilha}>
            {previa.erros.length ? (
              <>
                <Aviso tipo="erro" titulo="Nada foi gravado">
                  {previa.linhasValidas} de {previa.totalLinhas} linhas estão certas. Corrija a
                  planilha e confira de novo: a importação só acontece quando todas estiverem
                  certas.
                </Aviso>
                <Tabela
                  legenda="Erros encontrados"
                  linhas={previa.erros.map((e, id) => ({ ...e, id }))}
                  chaveLinha={(e) => String(e.id)}
                  colunas={[
                    { chave: 'linha', titulo: 'Linha', alinhamento: 'direita' },
                    { chave: 'campo', titulo: 'Coluna' },
                    { chave: 'mensagem', titulo: 'O que corrigir' },
                  ]}
                />
              </>
            ) : (
              <>
                <Aviso tipo="info">
                  {previa.totalLinhas === 1
                    ? 'A linha está certa.'
                    : `As ${previa.totalLinhas} linhas estão certas.`}{' '}
                  Confira a amostra e confirme para gravar.
                </Aviso>
                {confirmar.aviso}
                <Botao
                  carregando={confirmar.enviando}
                  onClick={() =>
                    void confirmar.executar(async () => {
                      const r = await chamar('importacaoConfirmar', { params: { id: previa.id } });
                      setGravados(r.gravados);
                    }, 'Importação concluída.')
                  }
                >
                  Confirmar importação
                </Botao>
              </>
            )}
            <Tabela
              legenda="Amostra das primeiras linhas"
              linhas={previa.amostra.map((dados, id) => ({ dados, id }))}
              chaveLinha={(l) => String(l.id)}
              colunas={colunas.map((c) => ({
                chave: c,
                titulo: c,
                render: (l: { dados: Record<string, unknown> }) => String(l.dados[c] ?? ''),
              }))}
            />
          </div>
        </Cartao>
      ) : null}

      {gravados ? (
        <Aviso tipo="sucesso" titulo="Importação concluída">
          <ul>
            {Object.entries(gravados).map(([nome, n]) => (
              <li key={nome}>
                {n} {ROTULO_GRAVADO[nome] ?? nome}
              </li>
            ))}
          </ul>
          {gravados.convites ? <Link to="/gestao/membros">Enviar os convites</Link> : null}
        </Aviso>
      ) : null}
    </div>
  );
}
