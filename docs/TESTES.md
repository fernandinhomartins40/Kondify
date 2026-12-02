# Ambiente de testes (demonstração)

Dados fictícios para testar o Kondify de ponta a ponta antes de vender: dois condomínios completos, mais de 150 contas e seis meses de histórico financeiro. **Tudo é inventado.** Os nomes, CNPJs, placas e telefones não pertencem a ninguém.

- **Site:** https://www.kondify.com.br/entrar
- **Senha de todas as contas de teste:** `Kondify@Demo2026`
- **E-mails:** terminam em `@kondify.test`. Esse domínio é reservado e nunca recebe mensagens. O sistema descarta os e-mails enviados para ele, sem gastar o envio. Por isso, **"esqueci minha senha" não funciona nessas contas**: para recuperar o acesso, rode o gerador de novo (veja [Restaurar](#restaurar-o-acesso-e-atualizar-os-dados)).

> Esta senha é pública, porque o repositório é público. Qualquer pessoa pode entrar nos condomínios de demonstração. Nunca coloque dados reais neles, e nunca dê papel de superadmin a uma conta `@kondify.test`.

**Limites das contas de demonstração** (para a senha pública não virar porta de abuso, D57 e D58):
- **Senha e conta:** não dá para trocar a senha nem excluir a conta. A tela mostra o aviso "Na conta de demonstração não é possível...".
- **Novo condomínio:** essas contas não criam condomínio. Para testar o assistente, use uma conta real.
- **E-mails:** nos dois condomínios DEMO, só sai e-mail para endereço `.test` (que também é descartado). Convites de morador, convites de cotação e avisos para endereços reais ficam na fila como enviados, mas nunca chegam. Para testar um convite de verdade, use o link manual.
- **Arquivos:** cada conta envia até 20 MB a cada 24 h, e cada condomínio DEMO guarda até 200 MB. Arquivo enviado e não usado em nenhum registro é apagado depois de 24 h (vale para todos os condomínios).
- **2FA:** continua liberado (a gestão é obrigada a ter). Se alguém ativar o 2FA de uma conta compartilhada, rode o gerador de novo para desligá-lo.

## 1. Os condomínios

| | Residencial Vila Serena (DEMO) | Edifício Solar dos Ipês (DEMO) |
|---|---|---|
| Unidades | 96 (Torres A, B e C, 8 andares, 4 apartamentos por andar) | 20 (10 andares, 2 apartamentos por andar) |
| Taxa ordinária total | R$ 52.000,00 por mês, mais 10% de fundo de reserva | R$ 14.000,00 por mês, mais 10% de fundo de reserva |
| Fração ideal | Pela área (62, 62, 78 e 96 m²). A soma dá exatamente 1,000000 | Igual para todos (88 m²) |
| Vencimento | Dia 10 | Dia 10 |
| Assinatura | Piloto até 31/12/2027 | Piloto até 31/12/2027 |
| Conteúdo | Tudo: financeiro, comunidade, portaria, manutenção e assembleias | Financeiro e moradores (serve para testar quem está em dois condomínios) |

## 2. Contas principais

| E-mail | Pessoa | Papel | Para testar |
|---|---|---|---|
| `demo.sindico@kondify.test` | Helena Duarte | **Síndica** da Vila Serena. Também é moradora (A-804) e proprietária no Solar dos Ipês (1001) | Gestão completa e troca de condomínio |
| `demo.subsindico@kondify.test` | Ricardo Nogueira | Subsíndico da Vila Serena e morador (B-302) | Gestão sem as funções exclusivas do síndico |
| `demo.conselheiro@kondify.test` | Sônia Albuquerque | Conselheira da Vila Serena e moradora (C-501) | Aprovação de contas a pagar e leitura do financeiro |
| `demo.administrativo@kondify.test` | Patrícia Lemos | Administrativo da Vila Serena | Operação do dia a dia |
| `demo.contador@kondify.test` | Marcos Viana | Contador dos dois condomínios | Leitura financeira e exportações |
| `demo.porteiro@kondify.test` | José Ferreira | Porteiro da Vila Serena | Tela da portaria: encomendas e visitantes |
| `demo.sindico2@kondify.test` | Fernando Rocha | Síndico do Solar dos Ipês e morador (101) | Gestão de um condomínio pequeno |

**Verificação em duas etapas:** síndico, subsíndico, conselheiro, administrativo e contador são obrigados a ativá-la no primeiro acesso. Tenha um app autenticador à mão, como o Google Authenticator. Moradores e porteiro entram só com a senha.

## 3. Moradores

Cada unidade tem um proprietário. O e-mail segue a torre e o número:

- **Vila Serena:** `demo.` + torre + número. Exemplos: `demo.a101@kondify.test`, `demo.b704@kondify.test`, `demo.c603@kondify.test`.
- **Solar dos Ipês:** `demo.ipes` + número. Exemplos: `demo.ipes101@kondify.test`, `demo.ipes502@kondify.test`.
- **Inquilinos:** uma em cada quatro unidades tem um, com `.inquilino` antes do `@`. Exemplos: `demo.a102.inquilino@kondify.test`, `demo.a202.inquilino@kondify.test`. Na Vila Serena, as unidades com inquilino terminam em 02 (102, 202... até 802, nas três torres). No Solar dos Ipês, são a 102, 302, 502, 702 e 902.

### Situações financeiras prontas

| Unidade | Situação | E-mail do proprietário |
|---|---|---|
| Vila Serena A-101 | Em dia | `demo.a101@kondify.test` |
| Vila Serena A-203 | 3 meses em aberto, e uma advertência mantida | `demo.a203@kondify.test` |
| Vila Serena B-401 | 1 mês em aberto | `demo.b401@kondify.test` |
| Vila Serena B-704 | 4 meses em aberto (bom para testar acordo) e uma multa notificada | `demo.b704@kondify.test` |
| Vila Serena C-102 | 2 meses em aberto, e uma multa em fase de defesa | `demo.c102@kondify.test` |
| Vila Serena C-603 | 1 mês em aberto | `demo.c603@kondify.test` |
| Solar dos Ipês 502 | 2 meses em aberto | `demo.ipes502@kondify.test` |

As outras unidades pagam em dia ou com poucos dias de atraso. Cerca de 1 em cada 10 boletos já pagos foi quitado com multa e juros.

## 4. O que já vem preenchido

**Financeiro (os dois condomínios):**
- **Cobranças:** dos 6 meses anteriores e do mês atual, sempre taxa ordinária mais fundo de reserva. São cerca de 800 boletos fictícios, do provedor "simulado".
- **Recebimentos:** cada boleto pago tem o recebimento lançado. Os pagos em atraso entram na conta "Multas e juros".
- **Despesas mensais:** folha, encargos, água, energia, limpeza, elevadores, jardinagem, administrativas e tarifas, cada uma com seu fornecedor. Água, energia e administrativas variam de um mês para outro.
- **Contas a pagar do mês:** uma aprovada, duas aguardando aprovação e uma em rascunho.
- **Cadastros:** plano de contas padrão, conta corrente e fundo de reserva.

**Comunidade e operação (Vila Serena):**
- **Comunicados:** 8, com leituras registradas. Um está fixado, e um pede confirmação de leitura.
- **Áreas comuns:** 4, com regras diferentes:
  - salão de festas, com aprovação manual e taxa de R$ 250;
  - churrasqueira;
  - quadra, sem taxa e com reservas de até 2 h;
  - espaço gourmet.
- **Reservas:** cerca de 40, do mês passado aos próximos 45 dias. Há reservas aprovadas, canceladas e pendentes de aprovação.
- **Ocorrências:** 12, abertas, em andamento, resolvidas e arquivadas, com respostas da síndica.
- **Multas e advertências:** 3.
- **Encomendas:** 32, das quais 8 aguardam retirada.
- **Visitantes:** 20. Os passados já saíram, um está dentro hoje e 7 estão pré-autorizados para os próximos dias.
- **Moradores:** cerca de 50 veículos e 20 pets.
- **Manutenção:** 8 itens, como AVCB, elevadores e para-raios. A limpeza da caixa d'água está **atrasada**, e as bombas vencem em 3 dias.
- **Assembleias:**
  - AGO de prestação de contas convocada para daqui a 20 dias, com 3 itens de pauta;
  - AGE de carregadores elétricos em rascunho.

## 5. Roteiro de testes sugerido

Marque cada item ao testar. Os números entre parênteses são as seções do PRD.

**Acesso e conta**
- [ ] Entrar como morador (`demo.a101`). Errar a senha e ver a mensagem neutra.
- [ ] Entrar como síndica e ativar a verificação em duas etapas. Sair e entrar de novo com o código.
- [ ] Trocar entre a Vila Serena e o Solar dos Ipês com a conta `demo.sindico`.

**Financeiro (síndica, subsíndico, conselheiro e contador)**
- [ ] Ver o painel financeiro, a inadimplência e o fluxo de caixa dos 6 meses.
- [ ] Gerar as cobranças do próximo mês e conferir o rateio pela fração.
- [ ] Fazer um acordo para a B-704 e ver as parcelas.
- [ ] Lançar uma despesa. Tentar editar um lançamento e ver que só é possível estornar.
- [ ] Aprovar as contas a pagar com a conselheira.
- [ ] Exportar o balancete com o contador.

**Morador**
- [ ] Na A-203, ver os boletos em aberto e a segunda via.
- [ ] Reservar a churrasqueira. Tentar reservar com a B-704: a inadimplência bloqueia.
- [ ] Abrir uma ocorrência e acompanhar a resposta.
- [ ] Ver as encomendas aguardando e confirmar um comunicado.
- [ ] Na C-102, apresentar uma defesa de multa.

**Portaria (`demo.porteiro`)**
- [ ] Registrar uma encomenda e dar baixa na retirada.
- [ ] Registrar a entrada e a saída de um visitante pré-autorizado.

**Gestão da comunidade (síndica)**
- [ ] Publicar um comunicado só para uma torre.
- [ ] Aprovar a reserva pendente do salão de festas.
- [ ] Responder a uma ocorrência e mudar a situação dela.
- [ ] Registrar a execução da manutenção atrasada da caixa d'água.
- [ ] Abrir a AGO no dia, votar com moradores e gerar a ata.

**Painel do dono (sua conta superadmin, não as de teste)**
- [ ] Ver os dois condomínios DEMO na lista de clientes.
- [ ] Liberar e bloquear o acesso manualmente, e desfazer depois.

## 6. Restaurar o acesso e atualizar os dados

O gerador pode ser rodado quantas vezes for preciso. A cada vez, ele:
- volta a senha de todas as contas de teste para `Kondify@Demo2026`;
- tira bloqueios e desliga a verificação em duas etapas. Quem já a ativou precisa ativar de novo;
- acrescenta as cobranças do mês corrente, se ainda não existirem.

O que os testes criaram ou mudaram continua lá: lançamentos, reservas, situações de cobrança e assim por diante.

**Na VPS (produção):**
```bash
cd /root/kondify/deploy && docker compose --profile ferramentas run --rm migrate \
  node node_modules/@kondify/db/dist/cli/demo.js
```

**No computador (banco local):**
```bash
pnpm db:demo
```

**Para tirar a demonstração do ar:** no painel do dono, use **Bloquear acesso** nos dois condomínios DEMO. Não há exclusão automática, porque os lançamentos financeiros são imutáveis.

## 7. Onde fica no código

- **Gerador:** `packages/db/src/seed/demo.ts`. A sequência é a mesma em toda execução (semente fixa), então os dados são sempre iguais. Para mudar quantidades ou nomes, edite o gerador.
- **Linha de comando:** `packages/db/src/cli/demo.ts`.
- **Descarte dos e-mails `.test`:** `ignorarDominioTeste` em `apps/worker/src/email.ts`.
- **Limites das contas compartilhadas:** `ehContaDemo` e `recusarNaDemo` em `apps/api/src/servicos/demo.ts`; o descarte por condomínio é `bloqueadoNaDemo`, em `apps/worker/src/email.ts`.
- **Testes:**
  - `packages/db/test/demo.test.ts` confere a idempotência, as frações e a inadimplência;
  - `apps/api/test/demo.test.ts` confere o login com a senha documentada, e que nenhuma tela de leitura falha com esses dados.
