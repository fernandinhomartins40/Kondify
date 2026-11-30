/** /gestao/configuracoes: dados, regras de cobrança, voto, régua e IA (PRD §5.2, §6.1). */
import { GESTAO, formatarCnpj } from '@kondify/shared';
import { CondominioAtualizarEntrada } from '@kondify/shared/api';
import { useState, type FormEvent } from 'react';
import { chamar, mensagemDeErro } from '../../api/cliente';
import type { RespostaDe } from '../../api/tipos';
import { validar } from '../../app/formulario';
import { Aviso, Botao, CaixaMarcacao, Campo, Cartao, Seletor } from '../../ui';
import { Conteudo, useAcao, useConsulta, usePaginada, usePode } from '../painel/comum';
import s from '../painel/Comum.module.css';
import { CADASTRO_VAZIO, CamposCondominio } from './CamposCondominio';
import { SECOES, mudancas, paraTextos, type CampoConfig } from './campos';

type Condominio = RespostaDe<'condominioObter'>;
type Documento = RespostaDe<'documentosListar'>['itens'][number];

export function Configuracoes() {
  const gestor = usePode(GESTAO);
  const condominio = useConsulta(['condominio'], (signal) => chamar('condominioObter', { signal }));
  return (
    <div className={s.pilha}>
      <h1>Configurações</h1>
      {!gestor ? (
        <Aviso tipo="info">Só o síndico e o subsíndico podem alterar as configurações.</Aviso>
      ) : null}
      <Conteudo consulta={condominio}>
        {(c) => (
          <div className={s.pilha} key={c.id}>
            <Dados condominio={c} gestor={gestor} />
            <Regras condominio={c} gestor={gestor} />
          </div>
        )}
      </Conteudo>
    </div>
  );
}

function Dados({ condominio: c, gestor }: { condominio: Condominio; gestor: boolean }) {
  const [form, setForm] = useState({
    razaoSocial: c.razaoSocial,
    nomeFantasia: c.nomeFantasia,
    tipo: c.tipo,
    endereco: { ...CADASTRO_VAZIO.endereco, ...c.endereco },
  });
  const [convencao, setConvencao] = useState(c.convencaoDocumentoId ?? '');
  const [regimento, setRegimento] = useState(c.regimentoDocumentoId ?? '');
  const { enviando, campos, setCampos, executar, aviso } = useAcao('condominio', 'me');

  async function salvar(e: FormEvent) {
    e.preventDefault();
    const { complemento } = form.endereco;
    const v = validar(CondominioAtualizarEntrada, {
      ...form,
      endereco: { ...form.endereco, complemento: complemento || undefined },
      convencaoDocumentoId: convencao || null,
      regimentoDocumentoId: regimento || null,
    });
    if (!v.ok) return setCampos(v.campos);
    await executar(() => chamar('condominioAtualizar', { corpo: v.dados }), 'Dados salvos.');
  }

  return (
    <Cartao titulo="Dados do condomínio">
      <p>CNPJ: {formatarCnpj(c.cnpj)}</p>
      <form onSubmit={salvar} noValidate>
        {aviso}
        <fieldset className={s.grupo} disabled={!gestor}>
          <legend className="sr-only">Dados do condomínio</legend>
          <CamposCondominio valor={form} onValor={setForm} campos={campos} />
          <div className={s.grade}>
            <SeletorDocumento
              pasta="convencao"
              rotulo="Convenção"
              valor={convencao}
              onValor={setConvencao}
              erro={campos.convencaoDocumentoId}
            />
            <SeletorDocumento
              pasta="regimento"
              rotulo="Regimento interno"
              valor={regimento}
              onValor={setRegimento}
              erro={campos.regimentoDocumentoId}
            />
          </div>
          {gestor ? (
            <Botao type="submit" carregando={enviando}>
              Salvar dados
            </Botao>
          ) : null}
        </fieldset>
      </form>
    </Cartao>
  );
}

function SeletorDocumento({
  pasta,
  rotulo,
  valor,
  onValor,
  erro,
}: {
  pasta: 'convencao' | 'regimento';
  rotulo: string;
  valor: string;
  onValor: (id: string) => void;
  erro?: string;
}) {
  const documentos = usePaginada<Documento>(['documentos', pasta], (cursor, signal) =>
    chamar('documentosListar', { signal, query: { cursor, limite: 100, pasta } }),
  );
  const itens = documentos.data?.pages.flatMap((p) => p.itens) ?? [];
  return (
    <Seletor
      rotulo={rotulo}
      opcional
      vazio="Nenhum documento"
      valor={valor}
      onValor={onValor}
      erro={erro ?? (documentos.error ? mensagemDeErro(documentos.error) : undefined)}
      ajuda="Envie o PDF em Documentos e escolha aqui."
      opcoes={[
        ...itens.map((d) => ({ valor: d.id, rotulo: `${d.titulo} (versão ${d.versao})` })),
        ...(valor && !itens.some((d) => d.id === valor)
          ? [{ valor, rotulo: 'Documento atual' }]
          : []),
      ]}
    />
  );
}

function Regras({ condominio: c, gestor }: { condominio: Condominio; gestor: boolean }) {
  const [base, setBase] = useState(() => paraTextos(c.configuracoes));
  const [form, setForm] = useState(base);
  const [canais, setCanais] = useState(c.configuracoes.regua.canais);
  const [canaisBase, setCanaisBase] = useState(canais);
  const { enviando, campos, setCampos, executar, aviso } = useAcao('condominio', 'economia');
  const erroDe = (caminho: string) => campos[caminho] ?? campos[`configuracoes.${caminho}`];

  async function salvar(e: FormEvent) {
    e.preventDefault();
    const m = mudancas(base, form);
    if (canais !== canaisBase)
      m.configuracoes.regua = { ...(m.configuracoes.regua as object), canais };
    if (Object.keys(m.campos).length) return setCampos(m.campos);
    if (!Object.keys(m.configuracoes).length) return setCampos({});
    await executar(async () => {
      const novo = await chamar('condominioAtualizar', {
        corpo: { configuracoes: m.configuracoes },
      });
      const textos = paraTextos(novo.configuracoes);
      setBase(textos);
      setForm(textos);
      setCanais(novo.configuracoes.regua.canais);
      setCanaisBase(novo.configuracoes.regua.canais);
    }, 'Configurações salvas.');
  }

  const controle = (campo: CampoConfig) => {
    const valor = form[campo.caminho] ?? '';
    const onValor = (v: string) => setForm((f) => ({ ...f, [campo.caminho]: v }));
    const erro = erroDe(campo.caminho);
    if (campo.tipo === 'sim_nao')
      return (
        <CaixaMarcacao
          key={campo.caminho}
          marcado={valor === 'true'}
          onMarcado={(v) => onValor(String(v))}
          erro={erro}
        >
          {campo.rotulo}
        </CaixaMarcacao>
      );
    const comum = { rotulo: campo.rotulo, ajuda: campo.ajuda, valor, onValor, erro };
    return campo.opcoes ? (
      <Seletor key={campo.caminho} {...comum} opcoes={campo.opcoes} />
    ) : (
      <Campo
        key={campo.caminho}
        {...comum}
        inputMode={campo.tipo === 'dias' ? 'text' : 'decimal'}
      />
    );
  };

  return (
    <form onSubmit={salvar} noValidate>
      {aviso}
      <fieldset className={`${s.grupo} ${s.pilha}`} disabled={!gestor}>
        <legend className="sr-only">Regras do condomínio</legend>
        {SECOES.map((secao) => (
          <Cartao key={secao.titulo} titulo={secao.titulo}>
            <div className={s.grade}>
              {secao.campos.filter((f) => f.tipo !== 'sim_nao').map(controle)}
            </div>
            {secao.campos.filter((f) => f.tipo === 'sim_nao').map(controle)}
            {secao.titulo === 'Régua de cobrança' ? (
              <fieldset className={s.grupo}>
                <legend>Canais dos lembretes</legend>
                {(
                  [
                    ['email', 'E-mail'],
                    ['push', 'Notificação no celular'],
                    ['whatsapp', 'WhatsApp'],
                  ] as const
                ).map(([canal, rotulo]) => (
                  <CaixaMarcacao
                    key={canal}
                    marcado={canais.includes(canal)}
                    onMarcado={(v) =>
                      setCanais((l) => (v ? [...l, canal] : l.filter((x) => x !== canal)))
                    }
                    erro={canal === 'whatsapp' ? erroDe('regua.canais') : undefined}
                  >
                    {rotulo}
                  </CaixaMarcacao>
                ))}
              </fieldset>
            ) : null}
          </Cartao>
        ))}
        {gestor ? (
          <Botao type="submit" carregando={enviando}>
            Salvar regras
          </Botao>
        ) : null}
      </fieldset>
    </form>
  );
}
