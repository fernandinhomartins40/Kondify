/**
 * CondoConta: "API pública" citada no PRD §8.3.
 *
 * NÃO DOCUMENTADO (DECISOES D25): a documentação da CondoConta não estava acessível na sessão de
 * implementação (29/11/2026) e não há contrato público conhecido para conferir endpoints,
 * autenticação e eventos. Para não inventar endpoints (D9), o adaptador FALHA FECHADO: declara
 * as capacidades, guarda credenciais e valida o token do webhook, mas registrar/consultar/
 * cancelar devolvem erro "não documentado" até o contrato oficial ser obtido com a CondoConta.
 * Quando o contrato chegar: preencher HOSTS_CONDOCONTA e as chamadas, com fixtures próprias.
 */
import { CAMPO_TOKEN_WEBHOOK, comoResultado, exigirCampos, validarTokenWebhook } from '../comum.js';
import { ErroBancario, type ProvedorBancario } from '../tipos.js';

/** Vazio de propósito: nenhuma chamada de saída é permitida até o contrato ser conferido. */
export const HOSTS_CONDOCONTA: readonly string[] = [];

const MENSAGEM =
  'Integração com a CondoConta pendente: o contrato oficial da API ainda não foi conferido. Use CNAB ou outro banco.';

function naoDocumentado(): never {
  throw new ErroBancario('nao_documentado', MENSAGEM);
}

export function criarProvedorCondoconta(): ProvedorBancario {
  return {
    id: 'condoconta',
    validacao: 'nao_documentado',
    capacidades: {
      api: true,
      pix: false,
      boletoHibrido: false,
      webhook: true,
      alterarVencimento: false,
      cnab: false,
    },
    camposCredenciais: [
      { nome: 'chaveApi', rotulo: 'Chave da API', segredo: true, obrigatorio: true },
      CAMPO_TOKEN_WEBHOOK,
    ],
    testarConexao: (cred) =>
      comoResultado(async () => {
        exigirCampos(cred, ['chaveApi']);
        return naoDocumentado();
      }),
    registrarCobranca: async () => naoDocumentado(),
    consultarCobranca: async () => naoDocumentado(),
    cancelarCobranca: () => comoResultado(async () => naoDocumentado()),
    validarWebhook: (headers, _corpo, cred, consulta) =>
      validarTokenWebhook(headers, cred, consulta),
    /** Sem contrato de evento: nenhum evento é extraído (o worker não baixa nada por aqui). */
    interpretarWebhook: () => [],
  };
}
