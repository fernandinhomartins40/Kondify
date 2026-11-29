/**
 * Adaptadores `cnab240` e `cnab400` (PRD §8.3): sem API. A cobrança é "registrada" localmente
 * (o nosso número é do condomínio) e vai ao banco na próxima remessa; baixa e alteração de
 * vencimento também seguem por remessa (instrução no item). O retorno é enviado pela tela.
 */
import { gerarRemessa240, lerRetorno240 } from '../cnab/cnab240.js';
import { gerarRemessa400, lerRetorno400 } from '../cnab/cnab400.js';
import { ErroBancario, type ProvedorBancario, type Resultado } from '../tipos.js';

const VIA_REMESSA: Resultado = {
  ok: false,
  erro: 'No CNAB esta instrução vai na próxima remessa ao banco.',
  codigo: 'nao_suportado',
};

function criar(id: 'cnab240' | 'cnab400'): ProvedorBancario {
  return {
    id,
    validacao: 'a_validar_em_homologacao',
    capacidades: {
      api: false,
      pix: false,
      boletoHibrido: false,
      webhook: false,
      alterarVencimento: false,
      cnab: true,
    },
    camposCredenciais: [],
    testarConexao: async () => ({
      ok: true,
      mensagem: 'CNAB não usa conexão: gere a remessa e envie ao banco.',
    }),
    async registrarCobranca(_cred, c) {
      if (!c.nossoNumero) {
        throw new ErroBancario(
          'entrada_invalida',
          'No CNAB o nosso número é reservado pelo condomínio.',
        );
      }
      return { nossoNumero: c.nossoNumero };
    },
    consultarCobranca: async () => {
      throw new ErroBancario('nao_suportado', 'No CNAB a situação chega pelo arquivo de retorno.');
    },
    cancelarCobranca: async () => VIA_REMESSA,
    gerarRemessa: id === 'cnab240' ? gerarRemessa240 : gerarRemessa400,
    lerRetorno: id === 'cnab240' ? lerRetorno240 : lerRetorno400,
  };
}

export const criarProvedorCnab240 = (): ProvedorBancario => criar('cnab240');
export const criarProvedorCnab400 = (): ProvedorBancario => criar('cnab400');
