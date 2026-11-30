import type { PapelCondominio } from '@kondify/shared';
import { ConviteEntrada } from '@kondify/shared/api';
import { useState, type FormEvent } from 'react';
import { chamar } from '../../api/cliente';
import type { RespostaDe } from '../../api/tipos';
import { validar } from '../../app/formulario';
import { ROTULO_PAPEL } from '../../app/rotulos';
import { Aviso, Botao, CaixaMarcacao, Campo, Cartao, Seletor, Tabela } from '../../ui';
import { BotaoConfirmar, Lista, formatarDataHora, useAcao, usePaginada } from '../painel/comum';
import s from '../painel/Comum.module.css';
import { SeletorUnidade } from '../unidades/SeletorUnidade';
import { PAPEIS_EDITAVEIS, SeletorSubtipo } from './papeis';

type Convite = RespostaDe<'conviteCriar'>;

const ROTULO_STATUS: Record<Convite['status'], string> = {
  pendente: 'Aguardando aceite',
  aceito: 'Aceito',
  expirado: 'Não enviado ou vencido',
  revogado: 'Revogado',
};

const VAZIO = {
  nome: '',
  email: '',
  telefone: '',
  papel: 'morador' as PapelCondominio,
  unidadeId: '',
  subtipo: 'proprietario',
  gerarLink: false,
};

export function Convites() {
  const convites = usePaginada<Convite>(['convites'], (cursor, signal) =>
    chamar('convitesListar', { signal, query: { cursor } }),
  );
  const [form, setForm] = useState(VAZIO);
  const [link, setLink] = useState<string | null>(null);
  const criar = useAcao('convites');
  const reenviar = useAcao('convites');
  const { campos } = criar;
  const morador = form.papel === 'morador';

  async function convidar(e: FormEvent) {
    e.preventDefault();
    setLink(null);
    const v = validar(ConviteEntrada, {
      nome: form.nome,
      email: form.email || undefined,
      telefone: form.telefone || undefined,
      papel: form.papel,
      gerarLink: form.gerarLink,
      ...(morador ? { unidadeId: form.unidadeId || undefined, subtipo: form.subtipo } : {}),
    });
    if (!v.ok) return criar.setCampos(v.campos);
    const ok = await criar.executar(
      async () => {
        const c = await chamar('conviteCriar', { corpo: v.dados });
        setLink(c.link ?? null);
      },
      form.gerarLink ? 'Link criado.' : 'Convite enviado.',
    );
    if (ok) setForm({ ...VAZIO, papel: form.papel, gerarLink: form.gerarLink });
  }

  return (
    <Cartao titulo="Convites">
      <div className={s.pilha}>
        <form onSubmit={convidar} noValidate>
          {criar.aviso}
          <div className={s.grade}>
            <Campo
              rotulo="Nome"
              maxLength={120}
              valor={form.nome}
              onValor={(nome) => setForm({ ...form, nome })}
              erro={campos.nome}
            />
            <Campo
              rotulo="E-mail"
              type="email"
              ajuda="A conta da pessoa usa este e-mail."
              valor={form.email}
              onValor={(email) => setForm({ ...form, email })}
              erro={campos.email}
            />
            <Campo
              rotulo="Telefone"
              opcional
              type="tel"
              valor={form.telefone}
              onValor={(telefone) => setForm({ ...form, telefone })}
              erro={campos.telefone}
            />
            <Seletor
              rotulo="Papel"
              valor={form.papel}
              onValor={(papel) => setForm({ ...form, papel: papel as PapelCondominio })}
              erro={campos.papel}
              opcoes={PAPEIS_EDITAVEIS.map((p) => ({ valor: p, rotulo: ROTULO_PAPEL[p] }))}
            />
            {morador ? (
              <>
                <SeletorUnidade
                  valor={form.unidadeId}
                  onValor={(unidadeId) => setForm({ ...form, unidadeId })}
                  erro={campos.unidadeId}
                />
                <SeletorSubtipo
                  valor={form.subtipo}
                  onValor={(subtipo) => setForm({ ...form, subtipo })}
                  erro={campos.subtipo}
                />
              </>
            ) : null}
          </div>
          <CaixaMarcacao
            marcado={form.gerarLink}
            onMarcado={(gerarLink) => setForm({ ...form, gerarLink })}
          >
            Gerar um link para eu mesmo enviar, sem e-mail
          </CaixaMarcacao>
          <Botao type="submit" carregando={criar.enviando}>
            Convidar
          </Botao>
        </form>
        {link ? (
          <Aviso tipo="sucesso" titulo="Link do convite (aparece só agora)">
            <p className={s.texto}>{link}</p>
            <p>Envie só para a pessoa convidada. Vale por 7 dias e para um único uso.</p>
          </Aviso>
        ) : null}
        {reenviar.aviso}
        <Lista consulta={convites}>
          {(itens) => (
            <Tabela
              legenda="Convites enviados"
              linhas={itens}
              chaveLinha={(c) => c.id}
              colunas={[
                { chave: 'nome', titulo: 'Nome' },
                { chave: 'email', titulo: 'E-mail' },
                { chave: 'papel', titulo: 'Papel', render: (c) => ROTULO_PAPEL[c.papel] },
                { chave: 'status', titulo: 'Situação', render: (c) => ROTULO_STATUS[c.status] },
                {
                  chave: 'expiraEm',
                  titulo: 'Validade',
                  render: (c) => (c.status === 'pendente' ? formatarDataHora(c.expiraEm) : ''),
                },
                {
                  chave: 'acoes',
                  titulo: 'Ações',
                  render: (c) =>
                    c.status === 'pendente' || c.status === 'expirado' ? (
                      <div className={s.linha}>
                        <Botao
                          variante="secundario"
                          tamanho="pequeno"
                          disabled={reenviar.enviando}
                          aria-label={`Enviar convite por e-mail para ${c.nome}`}
                          onClick={() =>
                            void reenviar.executar(
                              () => chamar('conviteReenviar', { params: { id: c.id } }),
                              'Convite enviado. O link anterior deixou de valer.',
                            )
                          }
                        >
                          Enviar por e-mail
                        </Botao>
                        <BotaoConfirmar
                          rotulo="Revogar"
                          titulo={`Revogar o convite de ${c.nome}?`}
                          texto="O link enviado deixa de funcionar."
                          sucesso="Convite revogado."
                          atualizar={['convites']}
                          acao={() => chamar('conviteRevogar', { params: { id: c.id } })}
                        />
                      </div>
                    ) : null,
                },
              ]}
            />
          )}
        </Lista>
      </div>
    </Cartao>
  );
}
