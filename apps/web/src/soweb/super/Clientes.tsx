import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { TIPOS_CONDOMINIO } from '@kondify/shared';
import { SuperClienteCriarEntrada } from '@kondify/shared/api';
import { chamar } from '../../api/cliente';
import type { RespostaDe } from '../../api/tipos';
import { validar } from '../../app/formulario';
import { Lista, useAcao, usePaginada } from '../../gestao/painel/comum';
import { Aviso, Botao, Campo, Cartao, Seletor, Tabela } from '../../ui';
import { Cabecalho, OPCOES_SITUACAO, Selo, baixarCsv, dia, useFiltros } from './comum';
import s from './Super.module.css';

type Cliente = RespostaDe<'superCondominio'>;

export const ROTULO_ACESSO: Record<Cliente['motivoAcesso'], string> = {
  bloqueio_manual: 'Bloqueado manualmente',
  liberacao_manual: 'Liberado manualmente',
  situacao: 'Limitado pela situação',
  vencida: 'Limitado por atraso',
  em_dia: 'Normal',
};
export function SeloAcesso({ c }: { c: Cliente }) {
  return (
    <Selo
      valor={c.escrita ? (c.motivoAcesso === 'liberacao_manual' ? 'piloto' : 'ativa') : 'suspensa'}
      texto={ROTULO_ACESSO[c.motivoAcesso]}
    />
  );
}

const ACESSOS = [
  { valor: 'liberado', rotulo: 'Liberação manual' },
  { valor: 'bloqueado', rotulo: 'Bloqueio manual' },
  { valor: 'limitado', rotulo: 'Só leitura (limitado)' },
];

export function Clientes() {
  const { valores, definir, query } = useFiltros(['busca', 'status', 'acesso'] as const);
  const [busca, setBusca] = useState(valores.busca);
  const [baixando, setBaixando] = useState(false);
  const clientes = usePaginada<Cliente>(['superCondominios', query], (cursor, signal) =>
    chamar('superCondominios', { signal, query: { ...query, cursor } as never }),
  );
  return (
    <div className={s.pilha}>
      <Cabecalho titulo="Clientes">
        <Botao
          variante="secundario"
          tamanho="pequeno"
          carregando={baixando}
          onClick={async () => {
            setBaixando(true);
            try {
              baixarCsv(await chamar('superClientesCsv', { query: query as never }));
            } finally {
              setBaixando(false);
            }
          }}
        >
          Exportar CSV
        </Botao>
        <Link to="/super/clientes/novo">Cadastrar cliente</Link>
      </Cabecalho>
      <form
        className={s.filtros}
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          definir({ busca: busca.trim() });
        }}
      >
        <Campo
          rotulo="Nome ou CNPJ completo"
          opcional
          maxLength={100}
          valor={busca}
          onValor={setBusca}
        />
        <Seletor
          rotulo="Situação"
          vazio="Todas"
          valor={valores.status}
          opcoes={OPCOES_SITUACAO}
          onValor={(v) => definir({ status: v })}
        />
        <Seletor
          rotulo="Acesso"
          vazio="Todos"
          valor={valores.acesso}
          opcoes={ACESSOS}
          onValor={(v) => definir({ acesso: v })}
        />
        <Botao type="submit">Buscar</Botao>
      </form>
      <Lista consulta={clientes}>
        {(itens) => (
          <Tabela
            legenda="Clientes"
            legendaOculta
            linhas={itens}
            chaveLinha={(c) => c.id}
            vazio="Nenhum cliente com estes filtros."
            colunas={[
              {
                chave: 'nome',
                titulo: 'Cliente',
                render: (c) => <Link to={`/super/clientes/${c.id}`}>{c.nomeFantasia}</Link>,
              },
              {
                chave: 'situacao',
                titulo: 'Situação',
                render: (c) => <Selo valor={c.statusAssinatura} />,
              },
              { chave: 'acesso', titulo: 'Acesso', render: (c) => <SeloAcesso c={c} /> },
              { chave: 'teste', titulo: 'Teste até', render: (c) => dia(c.pilotoAte) },
              {
                chave: 'unidades',
                titulo: 'Unidades',
                alinhamento: 'direita',
                render: (c) => c.unidades,
              },
            ]}
          />
        )}
      </Lista>
    </div>
  );
}

const vazio = {
  cnpj: '',
  razaoSocial: '',
  nomeFantasia: '',
  tipo: 'residencial',
  cep: '',
  logradouro: '',
  numero: '',
  complemento: '',
  bairro: '',
  cidade: '',
  uf: '',
  diaVencimento: '10',
  sindicoNome: '',
  sindicoEmail: '',
  motivo: '',
};

/** Cadastro pelo dono: cria o condomínio e convida o síndico por e-mail (sem senha). */
export function NovoCliente() {
  const navegar = useNavigate();
  const [f, setF] = useState(vazio);
  const [chave] = useState(() => crypto.randomUUID());
  const { enviando, executar, aviso, campos, setCampos } = useAcao('superCondominios');
  const campo = (k: keyof typeof vazio) => ({
    valor: f[k],
    onValor: (v: string) => setF((x) => ({ ...x, [k]: v })),
    erro:
      campos[k] ??
      campos[`endereco.${k}`] ??
      campos[`sindico.${k === 'sindicoNome' ? 'nome' : 'email'}`],
  });
  async function enviar(e: FormEvent) {
    e.preventDefault();
    const v = validar(SuperClienteCriarEntrada, {
      cnpj: f.cnpj,
      razaoSocial: f.razaoSocial,
      nomeFantasia: f.nomeFantasia,
      tipo: f.tipo,
      endereco: {
        cep: f.cep,
        logradouro: f.logradouro,
        numero: f.numero,
        complemento: f.complemento || undefined,
        bairro: f.bairro,
        cidade: f.cidade,
        uf: f.uf.toUpperCase(),
      },
      diaVencimento: Number(f.diaVencimento),
      sindico: { nome: f.sindicoNome, email: f.sindicoEmail },
      motivo: f.motivo,
      chave,
    });
    if (!v.ok) return setCampos(v.campos);
    let id = '';
    const ok = await executar(async () => {
      id = (await chamar('superClienteCriar', { corpo: v.dados })).id;
    }, 'Cliente cadastrado. O convite foi enviado ao síndico.');
    if (ok) navegar(`/super/clientes/${id}`);
  }
  return (
    <div className={s.pilha}>
      <Cabecalho titulo="Cadastrar cliente" />
      <Aviso tipo="info">
        O síndico recebe um convite por e-mail e cria a própria senha. Ninguém define senha por ele.
      </Aviso>
      <form onSubmit={enviar} noValidate className={s.pilha}>
        {aviso}
        <Cartao titulo="Condomínio">
          <div className={s.grade}>
            <Campo rotulo="CNPJ" inputMode="numeric" {...campo('cnpj')} />
            <Campo rotulo="Razão social" maxLength={200} {...campo('razaoSocial')} />
            <Campo rotulo="Nome fantasia" maxLength={200} {...campo('nomeFantasia')} />
            <Seletor
              rotulo="Tipo"
              opcoes={TIPOS_CONDOMINIO.map((t) => ({
                valor: t,
                rotulo: t[0]!.toUpperCase() + t.slice(1),
              }))}
              {...campo('tipo')}
            />
            <Campo
              rotulo="Dia de vencimento das cobranças"
              inputMode="numeric"
              maxLength={2}
              {...campo('diaVencimento')}
            />
          </div>
        </Cartao>
        <Cartao titulo="Endereço">
          <div className={s.grade}>
            <Campo rotulo="CEP" inputMode="numeric" maxLength={9} {...campo('cep')} />
            <Campo rotulo="Logradouro" maxLength={200} {...campo('logradouro')} />
            <Campo rotulo="Número" maxLength={20} {...campo('numero')} />
            <Campo rotulo="Complemento" opcional maxLength={100} {...campo('complemento')} />
            <Campo rotulo="Bairro" maxLength={100} {...campo('bairro')} />
            <Campo rotulo="Cidade" maxLength={100} {...campo('cidade')} />
            <Campo rotulo="UF" maxLength={2} {...campo('uf')} />
          </div>
        </Cartao>
        <Cartao titulo="Síndico">
          <div className={s.grade}>
            <Campo rotulo="Nome" maxLength={120} {...campo('sindicoNome')} />
            <Campo rotulo="E-mail" type="email" {...campo('sindicoEmail')} />
          </div>
        </Cartao>
        <Campo rotulo="Motivo (fica na auditoria)" maxLength={500} {...campo('motivo')} />
        <div className={s.linha}>
          <Botao type="submit" carregando={enviando}>
            Cadastrar e convidar
          </Botao>
          <Link to="/super/clientes">Cancelar</Link>
        </div>
      </form>
    </div>
  );
}
