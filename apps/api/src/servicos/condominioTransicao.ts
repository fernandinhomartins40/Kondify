/** Guia de saída da administradora (PRD §5.2, §8.6): itens do checklist e documentos por banco. */

export const CHECKLIST_TRANSICAO = [
  ['contrato', 'Conferir o prazo de aviso e a multa do contrato com a administradora'],
  ['edital', 'Convocar a assembleia que decide a autogestão (modelo de edital)'],
  ['ata', 'Assinar a ata da eleição do síndico e registrá-la em cartório'],
  ['notificacao', 'Notificar a administradora por escrito e pedir a prestação de contas final'],
  ['documentos', 'Receber os documentos: convenção, regimento, atas, contratos, folha e laudos'],
  ['dados', 'Receber as planilhas de unidades, saldos, inadimplência e cobranças em aberto'],
  ['cadastro', 'Cadastrar blocos, unidades e frações ideais (soma 1,000000)'],
  ['importacao', 'Importar as planilhas e conferir os saldos'],
  ['conta', 'Abrir ou atualizar a conta bancária no CNPJ do condomínio'],
  ['conector', 'Conectar o banco e fazer o teste de conexão'],
  ['convites', 'Convidar o conselho e os moradores'],
  ['aviso', 'Avisar os moradores de onde virá o próximo boleto'],
] as const;

const BASICOS = [
  'Cartão CNPJ do condomínio atualizado',
  'Convenção registrada no Cartório de Registro de Imóveis',
  'Ata de eleição do síndico registrada em cartório',
  'RG ou CNH e CPF do síndico',
  'Comprovante de endereço do síndico',
  'Comprovante de endereço do condomínio',
];

/** A lista base vale para todos; confirme com o gerente se o banco pede algo a mais. */
export const DOCUMENTOS_POR_BANCO: Record<string, string[]> = Object.fromEntries(
  [
    'Sicredi',
    'Sicoob',
    'PJBank',
    'CondoConta',
    'Cora',
    'Efí',
    'Itaú',
    'Bradesco',
    'Santander',
    'Banco do Brasil',
    'Caixa',
  ].map((banco) => [banco, BASICOS]),
);
