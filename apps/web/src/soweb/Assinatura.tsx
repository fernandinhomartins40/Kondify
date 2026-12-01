/** /assinatura: plano, contratação e faturas do SaaS (só no site, PRD §2.10 e §15). */
import { GESTAO, formatarDia, formatarReais } from '@kondify/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { chamar } from '../api/cliente';
import { useMe, type Me } from '../api/consultas';
import { definirCondominioAtivo, useCondominioArmazenado } from '../api/estado';
import type { RespostaDe } from '../api/tipos';
import { condominiosDoUsuario, papeisNoCondominio } from '../app/areas';
import {
  BotaoConfirmar,
  Conteudo,
  Lista,
  useAcao,
  useConsulta,
  usePaginada,
} from '../gestao/painel/comum';
import s from '../gestao/painel/Comum.module.css';
import { PaginaPublica } from '../telas/publicas';
import { Aviso, Botao, Cartao, Seletor, Tabela, useToast } from '../ui';

type Plano = RespostaDe<'assinaturaPlano'>;
type Fatura = RespostaDe<'assinaturaFaturas'>['itens'][number];

export const ROTULO_SITUACAO: Record<Plano['status'], string> = {
  piloto: 'Piloto (sem cobrança)',
  ativa: 'Ativa',
  inadimplente: 'Em atraso',
  suspensa: 'Suspensa (só leitura)',
  cancelada: 'Cancelada',
};
const ROTULO_FATURA: Record<Fatura['status'], string> = {
  pendente: 'A pagar',
  vencida: 'Vencida',
  paga: 'Paga',
  cancelada: 'Cancelada',
  estornada: 'Estornada',
};

export function Assinatura() {
  const me = useMe();
  return (
    <PaginaPublica>
      <h1>Assinatura do Kondify</h1>
      {me.data ? <EscolherCondominio me={me.data} /> : null}
    </PaginaPublica>
  );
}

function EscolherCondominio({ me }: { me: Me }) {
  const ativo = useCondominioArmazenado();
  const meus = condominiosDoUsuario(me).filter((c) =>
    papeisNoCondominio(me, c.id).some((p) => GESTAO.includes(p)),
  );
  const atual = meus.find((c) => c.id === ativo) ?? meus[0];
  const id = atual?.id;
  // A API recebe o condomínio ativo: ele precisa estar certo antes da primeira consulta.
  useEffect(() => {
    if (id && id !== ativo) definirCondominioAtivo(id);
  }, [id, ativo]);

  if (!atual) return <Aviso tipo="info">Só o síndico e o subsíndico veem a assinatura.</Aviso>;
  if (atual.id !== ativo) return null;
  return (
    <div className={s.pilha} key={atual.id}>
      {meus.length > 1 ? (
        <Seletor
          rotulo="Condomínio"
          valor={atual.id}
          opcoes={meus.map((c) => ({ valor: c.id, rotulo: c.nome }))}
          onValor={definirCondominioAtivo}
        />
      ) : (
        <p>{atual.nome}</p>
      )}
      <PlanoAtual />
      <Faturas />
    </div>
  );
}

function PlanoAtual() {
  const plano = useConsulta(['assinatura'], (signal) => chamar('assinaturaPlano', { signal }));
  return (
    <Conteudo consulta={plano}>
      {(p) => (
        <Cartao titulo="Plano">
          <div className={s.pilha}>
            <p>
              Situação: <strong>{ROTULO_SITUACAO[p.status]}</strong>
              {p.status === 'piloto' && p.pilotoAte ? ` até ${formatarDia(p.pilotoAte)}` : ''}
            </p>
            <p>
              Valor mensal: <strong>{formatarReais(p.valorMensalCentavos)}</strong>
            </p>
            {p.proximoVencimento ? (
              <p>
                Próximo vencimento: {formatarDia(p.proximoVencimento)} (
                {p.formaPagamento === 'pix' ? 'Pix' : 'boleto'})
              </p>
            ) : (
              <p className={s.suave}>
                {formatarReais(p.precoBaseCentavos)} por mês, mais{' '}
                {formatarReais(p.precoPorUnidadeCentavos)} para cada uma das {p.unidadesAtivas}{' '}
                unidades.
              </p>
            )}
            {p.proximoVencimento && p.status !== 'cancelada' ? (
              <div className={s.linha}>
                <BotaoConfirmar
                  rotulo="Cancelar assinatura"
                  titulo="Cancelar a assinatura do Kondify"
                  texto="Não haverá novas cobranças. Nenhum dado é apagado: você continua lendo e exportando tudo, e os moradores continuam vendo e pagando as próprias cobranças. Só o síndico pode cancelar."
                  sucesso="Assinatura cancelada."
                  atualizar={['assinatura', 'faturas']}
                  acao={() =>
                    chamar('assinaturaCancelar', {
                      corpo: { motivo: 'Cancelado pelo síndico em /assinatura' },
                    })
                  }
                />
              </div>
            ) : null}
            {p.proximoVencimento ? null : p.formaPagamento ? (
              <>
                <Aviso tipo="info">
                  Estamos criando sua assinatura. A primeira fatura aparece aqui em instantes.
                </Aviso>
                <Botao variante="secundario" onClick={() => void plano.refetch()}>
                  Atualizar
                </Botao>
              </>
            ) : (
              <Contratar />
            )}
          </div>
        </Cartao>
      )}
    </Conteudo>
  );
}

function Contratar() {
  const [forma, setForma] = useState<'pix' | 'boleto'>('pix');
  const { enviando, executar, aviso } = useAcao('assinatura', 'faturas');
  function contratar(e: FormEvent) {
    e.preventDefault();
    void executar(
      () => chamar('assinaturaContratar', { corpo: { formaPagamento: forma } }),
      'Pedido recebido.',
    );
  }
  return (
    <form onSubmit={contratar}>
      {aviso}
      <Seletor
        rotulo="Forma de pagamento"
        valor={forma}
        opcoes={[
          { valor: 'pix', rotulo: 'Pix' },
          { valor: 'boleto', rotulo: 'Boleto' },
        ]}
        onValor={(v) => setForma(v === 'boleto' ? 'boleto' : 'pix')}
        ajuda="A cobrança é mensal e separada das contas do condomínio."
      />
      <Botao type="submit" carregando={enviando}>
        Contratar assinatura
      </Botao>
    </form>
  );
}

function Faturas() {
  const avisar = useToast();
  const faturas = usePaginada<Fatura>(['faturas'], (cursor, signal) =>
    chamar('assinaturaFaturas', { signal, query: { cursor } }),
  );
  async function copiar(codigo: string) {
    try {
      await navigator.clipboard.writeText(codigo);
      avisar('Código Pix copiado.', 'sucesso');
    } catch {
      avisar('Não foi possível copiar o código.', 'erro');
    }
  }
  return (
    <Cartao titulo="Faturas">
      <Lista consulta={faturas}>
        {(itens) => (
          <Tabela
            legenda="Faturas do Kondify"
            legendaOculta
            linhas={itens}
            chaveLinha={(f) => f.id}
            colunas={[
              {
                chave: 'vencimento',
                titulo: 'Vencimento',
                render: (f) => formatarDia(f.vencimento),
              },
              { chave: 'valor', titulo: 'Valor', render: (f) => formatarReais(f.valorCentavos) },
              { chave: 'status', titulo: 'Situação', render: (f) => ROTULO_FATURA[f.status] },
              {
                chave: 'pagar',
                titulo: 'Pagar',
                render: (f) => {
                  const { pixCopiaECola: pix, urlBoleto } = f;
                  return (
                    <>
                      {pix ? (
                        <Botao
                          tamanho="pequeno"
                          variante="secundario"
                          onClick={() => void copiar(pix)}
                        >
                          Copiar Pix
                        </Botao>
                      ) : null}
                      {urlBoleto ? (
                        <a href={urlBoleto} target="_blank" rel="noopener noreferrer">
                          Abrir boleto
                        </a>
                      ) : null}
                    </>
                  );
                },
              },
            ]}
          />
        )}
      </Lista>
    </Cartao>
  );
}
