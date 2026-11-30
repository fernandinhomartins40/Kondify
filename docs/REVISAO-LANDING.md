# Revisão da landing SaaS — 30/11/2026

Implementação do conceito aprovado em `apps/web/src/soweb/Landing.tsx`, com identidade petróleo/dourado e assets da matriz corrigida V2. Os arquivos de produção ficam no código da web; o build não depende da pasta `output`.

## Comportamento

- Layout próprio da landing, com abertura fotográfica, apresentação ilustrativa do financeiro, recursos dos moradores, controle bancário, transição, calculadora, FAQ e chamada para cadastro.
- Menu mobile com estado anunciado, fechamento por Escape e retorno do foco. FAQ e calculadora usam `details/summary` nativos.
- Demonstração financeira estática, identificada como “Dados ilustrativos”. Despesas demonstrativas somam R$ 37.890,00; os dados não pertencem a um condomínio real.
- Calculadora com premissas do visitante, custo estimado da autogestão inicialmente vazio, valores convertidos diretamente em centavos inteiros e ausência de coleta dos valores.
- CTA de apresentação navega na página; CTA de cadastro usa a rota existente `/novo-condominio`. Sem preço público inventado: a rota `/precos` permanece com o conteúdo previamente existente. Contato por e-mail depende de `VITE_SUPORTE_EMAIL` válido.
- Assets WebP responsivos, fotos abaixo da abertura carregadas sob demanda, logos em SVG e ícones locais. Tipografia do sistema, sem CDN ou dependência nova.

## Verificação

- `pnpm --filter @kondify/web lint`.
- `pnpm --filter @kondify/web typecheck`.
- `pnpm --filter @kondify/web test`: 13 arquivos, 179 testes aprovados.
- `pnpm --filter @kondify/web build`.
- `pnpm --filter @kondify/web build:app`, com verificador das rotas proibidas nas lojas.
- Prettier nos arquivos novos e modificados e `git diff --check`.

O host da prévia integrada do navegador estava indisponível. A tentativa de revisão pelo Chrome foi interrompida pelo usuário com a tecla física Esc, antes da navegação para a página local. Nenhuma outra interação de interface foi realizada. Portanto, não foi concluída a inspeção visual renderizada em desktop/mobile; os breakpoints foram implementados, mas não há alegação de comparação visual ou de screenshot validado.

O build já usa módulos grandes da aplicação. O Vite pode emitir aviso de tamanho do chunk principal; não é erro de compilação. Não houve alteração no limite para ocultar o aviso.

## Revisão de segurança do diff

O comando nativo `/security-review` e o executável Claude Code não estão disponíveis nesta sessão. Foi feita revisão manual equivalente do diff, sem alegação de execução desse comando.

- Nenhuma rota de API, guarda, permissão, contrato, consulta ao banco ou isolamento entre condomínios foi alterado.
- Nenhuma credencial, chamada externa, coleta de formulário, rastreamento ou envio de dados foi adicionado.
- Não há `dangerouslySetInnerHTML`, execução de conteúdo dinâmico ou estilos inline. O e-mail configurável é validado antes de compor o link `mailto:`.
- SVGs da marca usam paths e cores locais, sem scripts ou referências externas. O resultado da calculadora é renderizado como texto pelo React.
- A calculadora limita formato e magnitude; utiliza centavos inteiros e não altera preço, cobrança, saldo ou estado financeiro da aplicação.
- Assets e código de marketing não entram no build nativo, confirmado pelo build e seu verificador.
- Nenhuma mudança de infraestrutura, publicação, commit ou push foi efetuada.

Nenhum achado alto ou crítico identificado nesse escopo. A revisão automatizada nativa citada no AGENTS.md permanece uma limitação do ambiente.
