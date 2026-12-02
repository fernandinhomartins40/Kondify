/** /prestador/convite/:token: conta leve do prestador (PRD §5.5). */
import { PrestadorCadastroEntrada } from '@kondify/shared/api';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { chamar } from '../api/cliente';
import { CHAVE_ME } from '../api/consultas';
import { validar } from '../app/formulario';
import { useAcao } from '../gestao/painel/comum';
import { LayoutConta } from '../telas/conta/LayoutConta';
import { Aviso, Botao, CaixaMarcacao, Campo } from '../ui';

const VAZIO = { nome: '', documento: '', email: '', telefone: '', senha: '' };

export function CadastroPrestador() {
  const { token = '' } = useParams();
  const navegar = useNavigate();
  const cliente = useQueryClient();
  const [v, setV] = useState(VAZIO);
  const [aceite, setAceite] = useState(false);
  const { enviando, campos, setCampos, executar, aviso } = useAcao();
  const campo = (nome: keyof typeof VAZIO) => ({
    valor: v[nome],
    onValor: (valor: string) => setV({ ...v, [nome]: valor }),
    erro: campos[nome],
  });

  async function enviar(e: FormEvent) {
    e.preventDefault();
    const r = validar(PrestadorCadastroEntrada, { ...v, token, aceiteTermos: aceite });
    if (!r.ok) return setCampos(r.campos);
    await executar(async () => {
      const { etapa } = await chamar('pCadastro', { corpo: r.dados });
      cliente.removeQueries({ queryKey: CHAVE_ME });
      navegar(etapa === 'totp' ? '/entrar?etapa=totp&voltar=%2Fp' : '/p', { replace: true });
    });
  }

  return (
    <LayoutConta
      titulo="Responder à cotação"
      subtitulo="Crie sua conta. Se este e-mail já tem uma, use a senha dela."
    >
      <form onSubmit={(e) => void enviar(e)} noValidate>
        {aviso}
        {campos.token ? <Aviso tipo="erro">Este link é inválido ou expirou.</Aviso> : null}
        <Campo rotulo="Nome ou razão social" maxLength={200} {...campo('nome')} />
        <Campo rotulo="CPF ou CNPJ" maxLength={18} inputMode="numeric" {...campo('documento')} />
        <Campo
          rotulo="E-mail que recebeu o convite"
          type="email"
          autoComplete="email"
          {...campo('email')}
        />
        <Campo rotulo="Telefone com DDD" type="tel" autoComplete="tel" {...campo('telefone')} />
        <Campo
          rotulo="Senha"
          senha
          autoComplete="new-password"
          ajuda="Pelo menos 10 caracteres. Evite senhas óbvias."
          {...campo('senha')}
        />
        <CaixaMarcacao marcado={aceite} onMarcado={setAceite} erro={campos.aceiteTermos}>
          Li e aceito os{' '}
          <Link to="/termos" target="_blank" rel="noopener noreferrer">
            termos de uso
          </Link>{' '}
          e a{' '}
          <Link to="/privacidade" target="_blank" rel="noopener noreferrer">
            política de privacidade
          </Link>
          .
        </CaixaMarcacao>
        <Botao type="submit" bloco carregando={enviando}>
          Continuar
        </Botao>
      </form>
      <Link to="/entrar?voltar=%2Fp">Já fiz este cadastro</Link>
    </LayoutConta>
  );
}
