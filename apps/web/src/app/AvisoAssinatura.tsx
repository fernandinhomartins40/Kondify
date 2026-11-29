import { MENSAGENS_ERRO } from '@kondify/shared/api';
import { useAssinaturaVencida } from '../api/estado';
import { LinkAssinatura } from '../soweb/destinos';
import { Aviso } from '../ui';

/** 402 `assinatura_vencida` (PRD §3): a leitura continua, as ações de escrita voltam depois. */
export function AvisoAssinatura() {
  const vencida = useAssinaturaVencida();
  if (!vencida) return null;
  return (
    <Aviso tipo="alerta" titulo="Assinatura vencida">
      <p>{MENSAGENS_ERRO.assinatura_vencida}</p>
      <LinkAssinatura />
    </Aviso>
  );
}
