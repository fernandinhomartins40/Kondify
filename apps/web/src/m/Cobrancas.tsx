/** /m/cobrancas: lista, detalhe, formas de pagamento, segunda via e acordo (PRD §5.3, §7.4). */
import { Link, useNavigate, useParams } from 'react-router-dom';
import { formatarCompetencia, formatarDia, type StatusCobranca } from '@kondify/shared';
import type { RespostaDe } from '../api/tipos';
import { Pagina } from '../gestao/comunicados/comum';
import { Acao, Baixar, gravar, hoje, useDados } from '../gestao/financeiro/comum';
import { QrCode } from '../telas/conta/QrCode';
import { Aviso, Cartao, ValorEmReais } from '../ui';
import { Cartoes, Copiar, Itens, Ver } from './comum';
import s from './m.module.css';

type Cobranca = RespostaDe<'mCobranca'>;

const STATUS: Record<StatusCobranca, string> = {
  rascunho: 'Em preparação',
  emitida: 'Em aberto',
  registrada: 'Em aberto',
  paga: 'Paga',
  vencida: 'Vencida',
  paga_em_atraso: 'Paga em atraso',
  em_acordo: 'Incluída em um acordo',
  cedida: 'Cedida à garantidora',
  cancelada: 'Cancelada',
};
const ABERTAS: StatusCobranca[] = ['emitida', 'registrada', 'vencida'];

function Acordo() {
  // O contrato traz só a primeira unidade: o rótulo diz qual é.
  const unidade = useDados('mUnidade').data;
  if (!unidade?.acordoVigente) return null;
  const { parcelasRestantes: n } = unidade.acordoVigente;
  return (
    <Aviso tipo="info" titulo={`Acordo vigente (${unidade.rotulo})`}>
      <p>{n === 1 ? 'Falta 1 parcela.' : `Faltam ${n} parcelas.`} Elas aparecem na lista abaixo.</p>
    </Aviso>
  );
}

function Grupo({ titulo, itens }: { titulo: string; itens: Cobranca[] }) {
  if (!itens.length) return null;
  return (
    <section aria-label={titulo}>
      <h2>{titulo}</h2>
      <Cartoes rotulo={titulo}>
        {itens.map((c) => (
          <li key={c.id}>
            <h3>
              <Link to={`/m/cobrancas/${c.id}`}>
                {formatarCompetencia(c.competencia)}, vence em {formatarDia(c.vencimento)}
              </Link>
            </h3>
            <p>
              <ValorEmReais centavos={c.valorAtualizadoCentavos} /> · {STATUS[c.status]} ·{' '}
              {c.unidadeRotulo}
            </p>
            {c.acordoId && c.status !== 'em_acordo' ? <p>Parcela de acordo</p> : null}
          </li>
        ))}
      </Cartoes>
    </section>
  );
}

export function Cobrancas() {
  return (
    <Pagina titulo="Cobranças">
      <Acordo />
      <Itens rota="mCobrancas" vazio="Nenhuma cobrança até agora.">
        {(itens) => (
          <>
            <Grupo titulo="Em aberto" itens={itens.filter((c) => ABERTAS.includes(c.status))} />
            <Grupo titulo="Histórico" itens={itens.filter((c) => !ABERTAS.includes(c.status))} />
          </>
        )}
      </Itens>
    </Pagina>
  );
}

function Pagar({ c }: { c: Cobranca }) {
  const navegar = useNavigate();
  return (
    <Cartao titulo="Como pagar">
      {c.status === 'vencida' ? (
        <Aviso tipo="alerta">
          <p>
            Esta cobrança venceu. O valor de hoje já inclui os encargos. Peça a segunda via para
            pagar com o valor e a data atualizados.
          </p>
        </Aviso>
      ) : null}
      {c.pixCopiaECola ? (
        <>
          <div className={s.qr}>
            {c.pixQrBase64 ? (
              <img
                src={`data:image/png;base64,${c.pixQrBase64}`}
                alt="QR code do Pix desta cobrança"
              />
            ) : (
              <QrCode texto={c.pixCopiaECola} rotulo="QR code do Pix desta cobrança" />
            )}
          </div>
          <Copiar rotulo="Pix copia e cola" texto={c.pixCopiaECola} />
        </>
      ) : null}
      {c.linhaDigitavel ? <Copiar rotulo="linha digitável" texto={c.linhaDigitavel} /> : null}
      {c.urlPdf ? (
        <Baixar rota="mCobrancaPdf" params={{ id: c.id }} nome={`cobranca-${c.competencia}.pdf`}>
          Baixar o PDF
        </Baixar>
      ) : null}
      {c.pixCopiaECola || c.linhaDigitavel ? null : (
        <p>O boleto e o Pix ainda não estão disponíveis. Tente mais tarde ou fale com o síndico.</p>
      )}
      <Acao
        rotulo="Segunda via"
        descricao="O valor é recalculado até a nova data. O código anterior pode deixar de valer."
        campos={[{ nome: 'novoVencimento', rotulo: 'Pagar até', tipo: 'dia', inicial: hoje() }]}
        enviar={gravar('mCobrancaSegundaVia', { id: c.id })}
        sucesso={(nova: Cobranca) => {
          // A segunda via pode ser outra cobrança.
          if (nova.id !== c.id) navegar(`/m/cobrancas/${nova.id}`, { replace: true });
          return 'Segunda via pronta.';
        }}
      />
    </Cartao>
  );
}

export function Cobranca() {
  const { id = '' } = useParams();
  const consulta = useDados('mCobranca', { params: { id } });
  return (
    <Pagina titulo="Cobrança">
      <Link to="/m/cobrancas">Voltar às cobranças</Link>
      <Ver consulta={consulta}>
        {(c) => {
          const aberta = ABERTAS.includes(c.status);
          return (
            <>
              <Cartao titulo={`${formatarCompetencia(c.competencia)} · ${c.unidadeRotulo}`}>
                <p className={s.destaque}>
                  <ValorEmReais centavos={c.valorAtualizadoCentavos} />
                </p>
                <p>
                  {STATUS[c.status]}. Vencimento: {formatarDia(c.vencimento)}.
                </p>
                {aberta && c.valorAtualizadoCentavos !== c.valorCentavos ? (
                  <p>
                    Valor emitido: <ValorEmReais centavos={c.valorCentavos} />. Acima está o valor
                    para pagar hoje.
                  </p>
                ) : null}
                {c.pagoEm ? <p>Paga em {formatarDia(c.pagoEm)}.</p> : null}
                <h3>O que está incluído</h3>
                <ul>
                  {c.itens.map((i, n) => (
                    <li key={n}>
                      {i.descricao}: <ValorEmReais centavos={i.valorCentavos} />
                    </li>
                  ))}
                </ul>
              </Cartao>
              {aberta ? <Pagar c={c} /> : null}
            </>
          );
        }}
      </Ver>
    </Pagina>
  );
}
