import { Aviso } from './Aviso';
import { Botao } from './Botao';

/** Falha ao carregar uma tela, com a mensagem pronta da API e "Tentar de novo". */
export function ErroTela({ mensagem, onTentar }: { mensagem: string; onTentar?: () => void }) {
  return (
    <div>
      <Aviso tipo="erro" titulo="Não foi possível carregar">
        <p>{mensagem}</p>
      </Aviso>
      {onTentar ? (
        <Botao variante="secundario" onClick={onTentar}>
          Tentar de novo
        </Botao>
      ) : null}
    </div>
  );
}
