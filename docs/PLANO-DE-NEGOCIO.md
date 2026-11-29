# Plano de negócio: Kondify

> Plataforma de autogestão condominial. Documento de referência do produto: o **porquê** e o **para quem**. O **o quê** está em `docs/PRD.md` e o **como** em `docs/PLANO-DE-IMPLEMENTACAO.md`.
>
> Nome comercial: **Kondify** · domínio: **www.kondify.com.br**.

---

## 1. Resumo

O Kondify é uma plataforma web com app nativo (Android e iOS) que permite a um condomínio **dispensar a administradora** e fazer autogestão com segurança. Ela junta:

1. **Gestão completa:** a lógica de sistemas como a Superlógica (rateio, cobrança, conciliação, inadimplência, prestação de contas), redesenhada para ser operada pelo síndico e pelo conselho.
2. **Comunidade:** a comunicação de apps como Winker e Gruvi (comunicados, reservas, ocorrências, encomendas, visitantes).
3. **Governança digital:** assembleia online com voto por fração ideal, ata e assinatura eletrônica.
4. **Conector bancário:** o condomínio conecta a conta que **já tem** (PJBank, Sicredi, CondoConta, Cora, Efí, Itaú, CNAB de qualquer banco), sem abrir conta nova.
5. **Marketplace de prestadores:** contadores, manutenção, limpeza e portaria, com cotação, contrato e pagamento.
6. **IA operacional:** lê notas fiscais, redige atas e relatórios e responde moradores com base no regimento.

**Promessa:** a gestão de uma administradora, com transparência em tempo real, por uma fração do custo.

---

## 2. O problema

- **Custo alto.** Administradoras cobram de 3% a 7% das despesas mensais. Nos condomínios atendidos pela administradora de referência do projeto, a média é de cerca de R$ 10 mil por mês.
- **Pouca transparência.** O morador vê um balancete mensal, semanas depois, e não sabe para onde vai o dinheiro.
- **Movimento já em curso.** A administradora de referência (cliente Superlógica) relata condomínios cancelando o contrato para fazer autogestão, inclusive condomínios grandes.
- **Autogestão improvisada.** Quem sai da administradora passa a usar planilha, WhatsApp e contador avulso, com risco jurídico e financeiro.
- **Ferramentas erradas.** Os ERPs (Superlógica, Group, uCondo) são vendidos para administradoras. O app dos moradores da Superlógica, o Gruvi, só funciona para condomínios administrados por parceiros da Superlógica: **quando o condomínio sai da administradora, os moradores perdem o app.**
- **Prestadores difíceis de achar.** Os condomínios terceirizam contador, limpeza, portaria e manutenção e precisam encontrar e avaliar cada um sozinhos.

---

## 3. Mercado

- 327.248 condomínios ativos e cerca de 39 milhões de moradores no Brasil (Censo Condominial 2025/2026).
- Taxa condominial média de R$ 516 por mês, com alta acima da inflação e inadimplência crescente.
- O Gruvi está em mais de 20 mil condomínios e tem nota 4,5 na App Store: os moradores esperam um app bom. **A barra de experiência é alta.**
- Fintechs de condomínio (PJBank, CondoConta) já provaram que o condomínio usa conta digital integrada a sistema.

### Público

| Fase | Público | Por quê |
|---|---|---|
| 1 | Condomínios médios e grandes saindo da administradora | Maior economia em jogo, decisão já tomada, conselho organizado |
| 2 | Condomínios pequenos já em autogestão | Volume alto, hoje usam planilha e WhatsApp |
| 3 | Síndicos profissionais com vários condomínios | Um cliente traz vários condomínios |
| Outro lado | Prestadores: contadores, manutenção, limpeza, portaria | Encontram clientes sem gastar com marketing |

**Personas:**
- **Síndico morador (Carlos, 52):** voluntário, pouco tempo, medo de errar nas contas e de responder juridicamente.
- **Conselheira fiscal (Marta, 61):** quer conferir cada despesa antes de aprovar.
- **Morador (Júlia, 34):** quer pagar a taxa pelo Pix, reservar o salão e saber quando a encomenda chegou.
- **Porteiro (Seu Antônio, 58):** registra encomendas e visitantes; precisa de uma tela simples.
- **Contador parceiro (Rafael, 40):** atende vários condomínios e quer receber os lançamentos organizados.

---

## 4. Concorrência e diferencial

| Concorrente | O que faz bem | Limitação para a autogestão |
|---|---|---|
| Superlógica, Group, uCondo | ERP financeiro completo | Vendidos para administradoras; a Superlógica distribui por 600+ administradoras parceiras e não vai incentivar o condomínio a sair delas |
| Gruvi (Superlógica) | App de morador bem avaliado | Só para condomínios de administradora parceira |
| Winker, CondomínioApp, Nok Nox | Comunicação, reservas, portaria | Gestão financeira limitada ou dependente da administradora |
| Condomínio Auto-Gestão, AlmahCondos | Baratos | Interfaces antigas, pouca automação, sem marketplace nem IA |
| CondoConta | Conta digital e receita garantida para condomínio | Não é sistema de gestão; depende de um ERP |
| SíndicoNet (cotações) | Portal de orçamentos | Fora da operação: não liga cotação ao financeiro nem ao conselho |

**Diferencial do Kondify:** substitui a administradora por inteiro. Gestão no nível da Superlógica, comunidade no nível do Winker/Gruvi, extrato do condomínio em tempo real para todos os moradores, assembleia digital com ata e assinatura, conector bancário multibanco e rede de prestadores, num só sistema, com um só login.

---

## 5. Modelo de receita

O condomínio paga pouco; prestadores e pagamentos completam a receita.

| Fonte | Quem paga | Como funciona |
|---|---|---|
| Assinatura | Condomínio | Valor por unidade com mínimo mensal. Hipótese a validar: R$ 1.500 a R$ 2.000 por mês para 200 unidades. Cobrança pelo Asaas (Pix e boleto), só no site |
| Pagamentos | Condomínio | Pequena taxa por boleto/Pix processado (quando a parceria bancária permitir) |
| Marketplace | Contadores e prestadores | Assinatura, taxa por orçamento recebido ou comissão sobre serviço fechado |
| Jurídico | Advogados | Só diretório com assinatura fixa, sem comissão e sem ranking por preço (regras da OAB) |
| Serviços financeiros (futuro) | Condomínio | Receita garantida, crédito para obras e seguros, por parceiros |

**Comparativo para o condomínio:** administradora a cerca de R$ 10 mil por mês contra plataforma + contador do marketplace por uma fração disso. O número exato entra na proposta comercial depois das entrevistas.

---

## 6. Conector bancário: a vantagem na migração

O condomínio que sai da administradora **já tem CNPJ, conta e documentação** (normalmente no PJBank, no Sicredi ou num banco tradicional). O Kondify não pede conta nova: o síndico **conecta a conta existente** e os próximos boletos saem pelo nosso sistema, na mesma conta e no mesmo CNPJ.

| Tipo | Exemplos | Como conectamos |
|---|---|---|
| Fintechs de condomínio | PJBank, CondoConta | API |
| Cooperativas | Sicredi, Sicoob | API (Sicredi) e CNAB 240 |
| Bancos digitais | Cora, Efí, Inter | API |
| Bancos tradicionais | Itaú, Bradesco, Santander, BB, Caixa | CNAB 240/400 (API depois) |
| Garantidoras | Duplique, CondoConta Receita Garantida | Unidades com crédito cedido são marcadas e não são cobradas em duplicidade |

Para quem ainda não tem conta: assistente de abertura com lista de documentos por banco (CNPJ, convenção registrada, ata de eleição do síndico, documentos do síndico) e modelos de edital e ata.

---

## 7. Entrada no mercado

1. **Piloto:** 3 a 5 condomínios em transição, indicados pela administradora de referência, com condições especiais e migração de dados feita por nós.
2. **Prova:** casos com economia mensal real e aumento de transparência, apresentáveis em assembleia.
3. **Indicação:** síndicos e conselheiros conversam entre si; programa de indicação com desconto.
4. **Conteúdo:** guia gratuito "como sair da administradora" e calculadora de economia.
5. **Concentração geográfica:** uma cidade até ter massa crítica de prestadores no marketplace.
6. **Marketplace em fases:** primeiro o síndico convida os prestadores que já usa; depois a rede abre; por fim começa a cobrança dos prestadores.

---

## 8. Roteiro

| Versão | Conteúdo |
|---|---|
| **1.0 (escopo do PRD)** | Migração, conector bancário (simulado + Sicredi, PJBank, CondoConta, Cora, Efí, CNAB 240/400), financeiro completo, transparência, comunidade, portaria, assembleia digital com ata e assinatura, manutenção, cotações com prestadores convidados, IA opcional, web + Android + iOS, cobrança da assinatura pelo Asaas |
| 1.x | Marketplace aberto, verificação de prestadores, módulo de funcionários com folha pelo contador, Open Finance para extratos, push nativo remoto, WhatsApp |
| 2.x | Receita garantida e crédito por parceiros, integrações de portaria (facial, interfone, armários) e telemetria |

---

## 9. Riscos

| Risco | Como reduzir |
|---|---|
| Síndico com medo de assumir a responsabilidade | Contador do marketplace incluído e rotinas guiadas passo a passo |
| Validade jurídica de assembleia e ata | Desenho revisado por advogado; modelo de cláusula de assembleia virtual para o regimento |
| Segurança do dinheiro e dos dados | O dinheiro nunca passa pela nossa conta; credenciais bancárias cifradas; auditoria de segurança antes de cada release |
| Acesso de API em contas abertas pela administradora (PJBank) | Confirmar com o PJBank e com a administradora de referência como o condomínio obtém as credenciais |
| Marketplace vazio no começo | Prestadores convidados pelos próprios síndicos |
| Troca de síndico a cada eleição | Conta do condomínio, não do síndico; kit de troca de síndico |
| Regras da OAB no jurídico | Só diretório, sem comissão |
| Capacidade da VPS compartilhada | Orçamento de memória e CPU por container e medição antes e depois (plano de implementação) |

---

## 10. Métricas

- Condomínios e unidades ativos.
- Economia gerada por condomínio (painel de economia).
- Cancelamento mensal.
- Percentual de moradores ativos no app por semana.
- Volume de cobranças emitidas e pagas pelo sistema.
- Tempo médio de fechamento do mês pelo síndico.
- Serviços contratados no marketplace.

---

## 11. Próximos passos do dono

- [x] Nome escolhido: Kondify; domínio `kondify.com.br`.
- [ ] Registrar a marca no INPI e reservar o nome nas lojas (Play e App Store).
- [ ] Entrevistar o amigo da administradora: motivos de cancelamento, o que os condomínios usam depois e como funciona o acesso ao PJBank.
- [ ] Entrevistar 10 a 15 síndicos que saíram da administradora.
- [ ] Validar o preço com pré-venda para o piloto.
- [ ] Fechar parceria com um contador e confirmar o acesso de API nos bancos do piloto.
- [ ] Rodar o prompt de implementação no Claude Code.

## Fontes

- [Censo Condominial via InfoMoney](https://www.infomoney.com.br/?p=3149567)
- [Group Software: taxa de administração](https://www.groupsoftware.com.br/blog/quanto-cobrar-para-administrar-condominio/)
- [Exame: Gruvi e Superlógica](https://exame.com/mercado-imobiliario/presente-em-108-mil-imoveis-superlogica-quer-ser-a-rede-social-dos-condominios)
- [SíndicoNet: Superlógica e administradoras](https://www.sindiconet.com.br/informese/grupo-superlogica-noticias-mercado)
- [Finsiders: PJBank e Superlógica](https://finsidersbrasil.com.br/2021/08/19/condominios-um-mercado-de-r-250-bi-na-mira-das-fintechs/)
- [SíndicoNet: banco digital para condomínio](https://www.sindiconet.com.br/informese/banco-digital-para-condominio-como-funciona-e-por-que-usar-mercado-conteudo-para-administradoras)
- [Lei 14.309/2022 (assembleia virtual)](https://www.planalto.gov.br/ccivil_03/_ato2019-2022/2022/lei/l14309.htm)
- [Migalhas: OAB e plataformas](https://www.migalhas.com.br/quentes/428666/plataformas-de-conexao-entre-advogados-e-clientes-fere-codigo-de-etica)
