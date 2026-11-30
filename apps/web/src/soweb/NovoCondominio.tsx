/** /novo-condominio: cadastro do condomínio (só no site; nunca no build do app, PRD §5). */
import { CondominioCriarEntrada } from '@kondify/shared/api';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { chamar } from '../api/cliente';
import { CHAVE_ME, limparDadosDeCondominio, useMe } from '../api/consultas';
import { definirCondominioAtivo } from '../api/estado';
import { validar } from '../app/formulario';
import { CADASTRO_VAZIO, CamposCondominio } from '../gestao/configuracoes/CamposCondominio';
import { useAcao } from '../gestao/painel/comum';
import { PaginaPublica } from '../telas/publicas';
import { Botao, CaixaMarcacao, Campo } from '../ui';

export function NovoCondominio() {
  const me = useMe();
  const cliente = useQueryClient();
  const navegar = useNavigate();
  const [cnpj, setCnpj] = useState('');
  const [cadastro, setCadastro] = useState(CADASTRO_VAZIO);
  const [diaVencimento, setDia] = useState('10');
  const [confirmou, setConfirmou] = useState(false);
  const { enviando, campos, setCampos, executar, aviso } = useAcao();

  // O criador vira síndico, e a API exige o 2FA antes.
  if (me.data && !me.data.totpAtivo)
    return (
      <Navigate to={`/2fa/configurar?voltar=${encodeURIComponent('/novo-condominio')}`} replace />
    );

  async function criar(e: FormEvent) {
    e.preventDefault();
    const { complemento } = cadastro.endereco;
    const v = validar(CondominioCriarEntrada, {
      ...cadastro,
      cnpj,
      endereco: { ...cadastro.endereco, complemento: complemento || undefined },
      diaVencimento: Number(diaVencimento),
      confirmouRequisitosAssembleia: confirmou,
    });
    if (!v.ok) return setCampos(v.campos);
    await executar(async () => {
      const novo = await chamar('condominioCriar', { corpo: v.dados });
      // A área da gestão só abre com o novo vínculo já na sessão.
      await cliente.invalidateQueries({ queryKey: CHAVE_ME });
      definirCondominioAtivo(novo.id);
      limparDadosDeCondominio(cliente);
      navegar('/gestao/transicao');
    }, 'Condomínio cadastrado.');
  }

  return (
    <PaginaPublica>
      <h1>Cadastrar condomínio</h1>
      <p>
        Você será o síndico no Kondify. Depois deste passo, cadastre ou importe as unidades, conecte
        o banco e convide o conselho e os moradores.
      </p>
      <form onSubmit={criar} noValidate>
        {aviso}
        <Campo
          rotulo="CNPJ do condomínio"
          inputMode="numeric"
          maxLength={18}
          valor={cnpj}
          onValor={setCnpj}
          erro={campos.cnpj}
        />
        <CamposCondominio valor={cadastro} onValor={setCadastro} campos={campos} />
        <Campo
          rotulo="Dia de vencimento da taxa"
          type="number"
          min={1}
          max={28}
          ajuda="De 1 a 28"
          valor={diaVencimento}
          onValor={setDia}
          erro={campos.diaVencimento}
        />
        <CaixaMarcacao marcado={confirmou} onMarcado={setConfirmou}>
          Confirmo que a convenção não proíbe assembleia eletrônica (Lei 14.309/2022). Dá para
          cadastrar sem confirmar.
        </CaixaMarcacao>
        <Botao type="submit" bloco carregando={enviando}>
          Cadastrar condomínio
        </Botao>
      </form>
    </PaginaPublica>
  );
}
