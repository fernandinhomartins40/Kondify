/** Modelos de edital, ata e carta da transição (PRD §8.6). Os campos entre colchetes são do síndico. */
import { formatarCnpj } from '@kondify/shared';
import type { RespostaDe } from '../../api/tipos';

type Condominio = RespostaDe<'condominioObter'>;

export interface Modelo {
  titulo: string;
  texto: string;
}

export function modelosDeTransicao(c: Condominio): Modelo[] {
  const e = c.endereco;
  const condominio = `${c.razaoSocial}, CNPJ ${formatarCnpj(c.cnpj)}`;
  const endereco = `${e.logradouro}, ${e.numero}${e.complemento ? `, ${e.complemento}` : ''}, ${e.bairro}, ${e.cidade}/${e.uf}, CEP ${e.cep}`;
  return [
    {
      titulo: 'Edital de convocação',
      texto: `EDITAL DE CONVOCAÇÃO DE ASSEMBLEIA GERAL EXTRAORDINÁRIA

${condominio}
${endereco}

Ficam os senhores condôminos convocados para a Assembleia Geral Extraordinária do dia [data], às [hora] em primeira convocação e às [hora] em segunda convocação, [local ou link], para deliberar sobre:

1. Encerramento do contrato com a administradora [nome] e início da autogestão;
2. Eleição do síndico, do subsíndico e dos membros do conselho, com mandato até [data];
3. Autorização para abrir ou atualizar a conta bancária no CNPJ do condomínio.

Condôminos podem ser representados por procuração, nos termos da convenção. Confira na convenção o prazo e a forma da convocação e quem pode votar.

[Cidade], [data].

[Nome de quem convoca]`,
    },
    {
      titulo: 'Ata de eleição do síndico (kit de troca)',
      texto: `ATA DA ASSEMBLEIA GERAL EXTRAORDINÁRIA

${condominio}
${endereco}

No dia [data], às [hora], em [primeira ou segunda] convocação, reuniram-se [local ou link] os condôminos da lista de presença anexa. Foram escolhidos para presidir a assembleia [nome] e para secretariá-la [nome].

1. Eleição do síndico: foi eleito(a) [nome completo], CPF [número], RG [número], residente em [endereço], com [votos] votos a favor, [votos] contra e [votos] abstenções, para o mandato de [data de início] a [data de fim].
2. Fica autorizada a atualização do representante legal do condomínio no banco, na Receita Federal e nos demais órgãos, com o encerramento dos poderes do síndico anterior, [nome completo].

Nada mais havendo a tratar, a assembleia foi encerrada às [hora] e esta ata foi lida, aprovada e assinada.

[Cidade], [data].

[Presidente da assembleia]        [Secretário(a)]        [Síndico(a) eleito(a)]`,
    },
    {
      titulo: 'Carta ao banco: atualização do representante (kit de troca)',
      texto: `Ao banco [nome], agência [número]

Assunto: atualização do representante legal da conta [número]

${condominio}, com sede em ${endereco}, informa a eleição de [nome completo], CPF [número], como síndico(a), com mandato de [data de início] a [data de fim], conforme a ata anexa.

Pedimos a inclusão do novo representante e a revogação dos acessos e poderes de [nome do síndico anterior].

Anexos: ata de eleição registrada, convenção registrada, cartão CNPJ atualizado, documento com foto, CPF e comprovante de endereço do(a) novo(a) síndico(a), e comprovante de endereço do condomínio.

[Cidade], [data].

[Novo(a) síndico(a)]`,
    },
  ];
}
