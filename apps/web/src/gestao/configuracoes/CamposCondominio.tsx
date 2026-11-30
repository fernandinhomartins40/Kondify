import { TIPOS_CONDOMINIO } from '@kondify/shared';
import type { RespostaDe } from '../../api/tipos';
import { Campo, Seletor } from '../../ui';
import s from '../painel/Comum.module.css';

type Condominio = RespostaDe<'condominioObter'>;

export const CADASTRO_VAZIO = {
  razaoSocial: '',
  nomeFantasia: '',
  tipo: 'residencial' as Condominio['tipo'],
  endereco: {
    cep: '',
    logradouro: '',
    numero: '',
    complemento: '',
    bairro: '',
    cidade: '',
    uf: '',
  },
};
export type Cadastro = typeof CADASTRO_VAZIO;

const ROTULO_TIPO: Record<Condominio['tipo'], string> = {
  residencial: 'Residencial',
  comercial: 'Comercial',
  misto: 'Misto',
};

/** Nome, tipo e endereço: usados em /gestao/configuracoes e no cadastro do condomínio. */
export function CamposCondominio({
  valor,
  onValor,
  campos,
}: {
  valor: Cadastro;
  onValor: (v: Cadastro) => void;
  campos: Record<string, string>;
}) {
  const texto = (nome: 'razaoSocial' | 'nomeFantasia', rotulo: string) => (
    <Campo
      rotulo={rotulo}
      maxLength={200}
      valor={valor[nome]}
      onValor={(v) => onValor({ ...valor, [nome]: v })}
      erro={campos[nome]}
    />
  );
  const endereco = (nome: keyof Cadastro['endereco'], rotulo: string, maxLength: number) => (
    <Campo
      rotulo={rotulo}
      maxLength={maxLength}
      opcional={nome === 'complemento'}
      inputMode={nome === 'cep' ? 'numeric' : undefined}
      valor={valor.endereco[nome]}
      onValor={(v) =>
        onValor({
          ...valor,
          endereco: { ...valor.endereco, [nome]: nome === 'uf' ? v.toUpperCase() : v },
        })
      }
      erro={campos[`endereco.${nome}`]}
    />
  );
  return (
    <div className={s.grade}>
      {texto('razaoSocial', 'Razão social')}
      {texto('nomeFantasia', 'Nome do condomínio')}
      <Seletor
        rotulo="Tipo de condomínio"
        valor={valor.tipo}
        onValor={(tipo) => onValor({ ...valor, tipo: tipo as Condominio['tipo'] })}
        erro={campos.tipo}
        opcoes={TIPOS_CONDOMINIO.map((t) => ({ valor: t, rotulo: ROTULO_TIPO[t] }))}
      />
      {endereco('cep', 'CEP', 9)}
      {endereco('logradouro', 'Rua ou avenida', 200)}
      {endereco('numero', 'Número', 20)}
      {endereco('complemento', 'Complemento', 100)}
      {endereco('bairro', 'Bairro', 100)}
      {endereco('cidade', 'Cidade', 100)}
      {endereco('uf', 'UF', 2)}
    </div>
  );
}
