/** Leituras de água e gás, por digitação ou arquivo CSV (PRD §5.2). */
import { useState, type ChangeEvent, type FormEvent } from 'react';
import { OPERACAO, lerReais, somarMeses } from '@kondify/shared';
import { chamar, mensagemDeErro } from '../../api/cliente';
import type { CorpoDe, RespostaDe } from '../../api/tipos';
import { Aviso, Botao, Campo, Seletor, Tabela, ValorEmReais, useToast } from '../../ui';
import {
  Consultar,
  Filtros,
  Pagina,
  mesAtual,
  useAtualizar,
  useDados,
  usePode,
  useTodos,
} from './comum';
import s from './financeiro.module.css';

type Tipo = 'agua' | 'gas';
type Leitura = RespostaDe<'consumoListar'>['itens'][number];
type Linha = { anterior: string; atual: string };

/**
 * Leitura no formato brasileiro ("1234", "1.234" ou "1.234,567") para o da API. "10.5" é recusado:
 * adivinhar se o ponto é de milhar mudaria o valor cobrado.
 */
export function lerMedidor(texto: string): string | null {
  const m = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,3}))?$/.exec(texto.trim());
  if (!m) return null;
  return m[1]!.replace(/\./g, '') + (m[2] ? `.${m[2]}` : '');
}

/** Valor da API ("1234.500") como o usuário digita ("1234,500"). */
const mostrar = (valor: string) => valor.replace('.', ',');

/** Linhas "unidade;anterior;atual". Uma linha sem unidade conhecida recusa o arquivo todo. */
export function lerCsvLeituras(
  texto: string,
  unidades: { id: string; rotulo: string }[],
): Record<string, Linha> {
  const porRotulo = new Map(unidades.map((u) => [u.rotulo.toLowerCase(), u.id]));
  const saida: Record<string, Linha> = {};
  texto
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .forEach((linha, i) => {
      if (!linha.trim()) return;
      const [rotulo = '', anterior = '', atual = ''] = linha
        .split(';')
        .map((c) => c.trim().replace(/^"(.*)"$/, '$1'));
      const id = porRotulo.get(rotulo.toLowerCase());
      if (!id && i === 0) return; // cabeçalho
      if (!id) throw new Error(`Linha ${i + 1}: a unidade "${rotulo}" não existe.`);
      if (saida[id]) throw new Error(`Linha ${i + 1}: a unidade "${rotulo}" está repetida.`);
      saida[id] = { anterior, atual };
    });
  return saida;
}

function Formulario({
  tipo,
  competencia,
  unidades,
  iniciais,
}: {
  tipo: Tipo;
  competencia: string;
  unidades: { id: string; rotulo: string }[];
  iniciais: Record<string, Linha>;
}) {
  const atualizar = useAtualizar();
  const avisar = useToast();
  const [linhas, setLinhas] = useState(iniciais);
  const [tarifa, setTarifa] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function importar(e: ChangeEvent<HTMLInputElement>) {
    const arquivo = e.target.files?.[0];
    e.target.value = '';
    if (!arquivo) return;
    try {
      const lidas = lerCsvLeituras(await arquivo.text(), unidades);
      setLinhas((a) => ({ ...a, ...lidas }));
      setErro(null);
      avisar(`${Object.keys(lidas).length} leituras carregadas. Confira e salve.`, 'info');
    } catch (ex) {
      setErro((ex as Error).message);
    }
  }

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (enviando) return;
    const tarifaCentavos = lerReais(tarifa);
    if (tarifaCentavos === null) {
      setErro('Informe a tarifa por m³.');
      return;
    }
    const leituras: CorpoDe<'consumoRegistrar'>['leituras'] = [];
    let ruim: string | null = null;
    for (const u of unidades) {
      const linha = linhas[u.id];
      if (!linha?.atual.trim()) continue;
      const leituraAnterior = lerMedidor(linha.anterior);
      const leituraAtual = lerMedidor(linha.atual);
      if (leituraAnterior === null || leituraAtual === null) ruim ??= u.rotulo;
      else leituras.push({ unidadeId: u.id, leituraAnterior, leituraAtual });
    }
    if (ruim || !leituras.length) {
      setErro(
        ruim
          ? `Confira as leituras de ${ruim}. Exemplo: 1234,567.`
          : 'Preencha ao menos uma leitura.',
      );
      return;
    }
    setErro(null);
    setEnviando(true);
    try {
      await chamar('consumoRegistrar', {
        corpo: {
          tipo,
          competencia,
          leituras,
          tarifaCentavosPorUnidadeMedida: tarifaCentavos,
        },
      });
      await atualizar();
      avisar('Leituras salvas.', 'sucesso');
    } catch (ex) {
      setErro(mensagemDeErro(ex));
    } finally {
      setEnviando(false);
    }
  }

  const mudar = (id: string, campo: keyof Linha, valor: string) =>
    setLinhas((a) => ({
      ...a,
      [id]: { anterior: a[id]?.anterior ?? '', atual: a[id]?.atual ?? '', [campo]: valor },
    }));

  return (
    <form className={s.formulario} onSubmit={(e) => void salvar(e)} noValidate>
      <label>
        Importar CSV (unidade;anterior;atual){' '}
        <input type="file" accept=".csv,text/csv" onChange={(e) => void importar(e)} />
      </label>
      {erro ? (
        <Aviso tipo="erro">
          <p>{erro}</p>
        </Aviso>
      ) : null}
      <Campo
        rotulo="Tarifa por m³"
        valor={tarifa}
        onValor={setTarifa}
        inputMode="decimal"
        ajuda="Vale para todas as leituras salvas abaixo."
      />
      {unidades.map((u) => (
        <div key={u.id} className={s.linha}>
          <Campo
            rotulo={`${u.rotulo}: anterior`}
            valor={linhas[u.id]?.anterior ?? ''}
            onValor={(v) => mudar(u.id, 'anterior', v)}
            inputMode="decimal"
          />
          <Campo
            rotulo={`${u.rotulo}: atual`}
            valor={linhas[u.id]?.atual ?? ''}
            onValor={(v) => mudar(u.id, 'atual', v)}
            inputMode="decimal"
          />
        </div>
      ))}
      <Botao type="submit" carregando={enviando}>
        Salvar leituras
      </Botao>
    </form>
  );
}

export function Consumo() {
  const podeLer = usePode()(OPERACAO);
  const [competencia, setCompetencia] = useState(mesAtual());
  const [tipo, setTipo] = useState<Tipo>('agua');
  const unidades = useTodos('unidadesListar');
  const doMes = useDados('consumoListar', { query: { competencia, tipo } }, !!competencia);
  const doAnterior = useDados(
    'consumoListar',
    { query: { competencia: competencia && somarMeses(competencia, -1), tipo } },
    !!competencia,
  );

  /** O que já foi salvo no mês; senão, a leitura atual do mês anterior. */
  function iniciais(salvas: Leitura[], anteriores: Leitura[]): Record<string, Linha> {
    return Object.fromEntries([
      ...anteriores.map(
        (l) => [l.unidadeId, { anterior: mostrar(l.leituraAtual), atual: '' }] as const,
      ),
      ...salvas.map(
        (l) =>
          [
            l.unidadeId,
            { anterior: mostrar(l.leituraAnterior), atual: mostrar(l.leituraAtual) },
          ] as const,
      ),
    ]);
  }

  return (
    <Pagina titulo="Consumo">
      <Filtros>
        <Campo rotulo="Mês" type="month" valor={competencia} onValor={setCompetencia} />
        <Seletor
          rotulo="Tipo"
          valor={tipo}
          onValor={(v) => setTipo(v as Tipo)}
          opcoes={[
            { valor: 'agua', rotulo: 'Água' },
            { valor: 'gas', rotulo: 'Gás' },
          ]}
        />
      </Filtros>
      {competencia ? (
        <Consultar consulta={unidades}>
          {(lista) => (
            <Consultar consulta={doMes}>
              {({ itens }) => (
                <>
                  <Tabela
                    legenda="Leituras salvas"
                    linhas={itens}
                    chaveLinha={(l) => l.id}
                    vazio="Nenhuma leitura neste mês."
                    colunas={[
                      {
                        chave: 'unidade',
                        titulo: 'Unidade',
                        render: (l) => lista.find((u) => u.id === l.unidadeId)?.rotulo,
                      },
                      { chave: 'consumo', titulo: 'Consumo (m³)' },
                      {
                        chave: 'valor',
                        titulo: 'Valor',
                        alinhamento: 'direita',
                        render: (l) => <ValorEmReais centavos={l.valorCentavos} />,
                      },
                    ]}
                  />
                  {podeLer ? (
                    <Consultar consulta={doAnterior}>
                      {(anterior) => (
                        <Formulario
                          key={`${competencia} ${tipo}`}
                          tipo={tipo}
                          competencia={competencia}
                          unidades={lista}
                          iniciais={iniciais(itens, anterior.itens)}
                        />
                      )}
                    </Consultar>
                  ) : null}
                </>
              )}
            </Consultar>
          )}
        </Consultar>
      ) : null}
    </Pagina>
  );
}
