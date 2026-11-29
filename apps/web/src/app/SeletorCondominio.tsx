import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { limparDadosDeCondominio, type Me } from '../api/consultas';
import { definirCondominioAtivo } from '../api/estado';
import { Seletor } from '../ui';
import { condominiosDoUsuario, rotaInicial } from './areas';

/**
 * Seletor de condomínio no topo (PRD §5.1), só quando o usuário pertence a mais de um.
 * Trocar limpa o cache do condomínio anterior e leva à casa do papel no novo.
 */
export function SeletorCondominio({ me, ativo }: { me: Me; ativo: string | null }) {
  const cliente = useQueryClient();
  const navegar = useNavigate();
  const condominios = condominiosDoUsuario(me);
  if (condominios.length < 2) return null;
  return (
    <Seletor
      rotulo="Condomínio"
      valor={ativo ?? ''}
      opcoes={condominios.map((c) => ({ valor: c.id, rotulo: c.nome }))}
      onValor={(id) => {
        if (id === ativo) return;
        definirCondominioAtivo(id);
        limparDadosDeCondominio(cliente);
        navegar(rotaInicial(me, id));
      }}
    />
  );
}
