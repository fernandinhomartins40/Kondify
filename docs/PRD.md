# PRD: Kondify (versão 1.0)

> Fonte da verdade do **comportamento** do produto. O porquê está em `docs/PLANO-DE-NEGOCIO.md`; o como (stack, deploy, agentes, segurança e VPS) está em `docs/PLANO-DE-IMPLEMENTACAO.md`. Se este PRD e o plano divergirem, **o PRD vale para o comportamento e o plano vale para a infraestrutura**. Decisões tomadas durante a implementação vão para `docs/DECISOES.md` (formato D1, D2...), como no Fuse Aprova.
>
> Identidade: nome **Kondify**, slug `kondify`, domínio `www.kondify.com.br`.
>
> Legenda: ✅ obrigatório na 1.0 · ⏭️ fora da 1.0 (só deixar o modelo de dados e a interface preparados quando indicado).

---

## 1. Contexto

### 1.1 O produto
Plataforma de **autogestão condominial**: o próprio condomínio (síndico, conselho e moradores) opera a gestão financeira, a comunicação, a governança e a contratação de prestadores, sem administradora. Um único deploy atende **vários condomínios** (multi-inquilino). Web (PWA) + app nativo Android e iOS (Capacitor), com o mesmo código React.

### 1.2 Posicionamento
Híbrido: a lógica de gestão das plataformas de administradora (Superlógica e similares), moldada para quem não é contador, mais a comunicação de apps como Winker e Gruvi, mais governança digital, conector bancário multibanco, marketplace de prestadores e IA.

### 1.3 Proposta de valor
- **Síndico:** fecha o mês em minutos, sem planilha, com o sistema calculando rateio, multa, juros e prestação de contas.
- **Conselho:** aprova despesas no app e confere cada nota fiscal.
- **Morador:** paga pelo Pix, vê o extrato do condomínio em tempo real, reserva áreas, recebe avisos de encomenda e vota em assembleia pelo celular.
- **Condomínio:** economiza o que pagava à administradora.

---

## 2. Regras de negócio (não negociáveis)

1. **O dinheiro do condomínio nunca passa pela conta da plataforma.** Toda cobrança é emitida na conta bancária do próprio condomínio (CNPJ do condomínio).
2. **O servidor é a fonte da verdade** de saldo, cobrança, voto, quórum, permissão e assinatura. O cliente só exibe.
3. **Valores em centavos (inteiros)** em todo o sistema (`bigint` no banco, `number` inteiro no TypeScript, nunca `float`). Formatação só na borda.
4. **Lançamento financeiro é imutável.** Corrigir = estornar e lançar de novo. Mês fechado não aceita lançamento novo com data dele (só estorno com data atual e justificativa).
5. **Isolamento total entre condomínios.** Nenhuma consulta lê ou escreve dado de outro condomínio. Garantido em três camadas: guarda de rota, camada de repositório que exige `condominioId` e políticas RLS do PostgreSQL (plano de implementação, seção Segurança).
6. **Fuso America/Sao_Paulo** em toda regra de data (vencimento, competência, prazo de edital, fechamento).
7. **Português do Brasil** em toda a interface, mensagens de erro e e-mails.
8. **Credenciais bancárias e segredos TOTP cifrados** em repouso (AES-256-GCM com chave mestra do `.env`). Nunca aparecem em log, resposta de API ou backup em texto claro.
9. **Toda ação sensível é auditada** (quem, quando, IP, porta, antes/depois): lançamentos, estornos, permissões, credenciais, votos, assinaturas, exportações.
10. **Cobrança da assinatura do SaaS só no site** (Asaas, Pix e boleto), nunca dentro do app nativo (regras das lojas, como no Fuse Aprova).
11. **Sem SaaS de terceiros na infraestrutura:** nada de Supabase, Firebase, Vercel, Clerk, Auth0, Sentry SaaS, Google Analytics, Google Fonts ou CDN. Exceções permitidas e isoladas por adaptador: bancos, Asaas, e-mail (SMTP/Velomail do dono), gateway de IA do dono (Fusai) e WhatsApp (Evolution API do dono, opcional).
12. **IA é opcional e assistiva.** Sem chave configurada, tudo funciona manualmente. A IA nunca lança, aprova ou paga nada sozinha: ela sugere e um humano confirma.

---

## 3. Perfis e permissões

Um usuário pode pertencer a vários condomínios com papéis diferentes (tabela `membros`).

| Papel | Escopo | Pode |
|---|---|---|
| `superadmin` | Plataforma | Painel `/super`: condomínios, assinaturas, suporte, saúde do sistema. **Não** vê dados financeiros detalhados de um condomínio sem um acesso de suporte concedido pelo síndico (registro em auditoria, expira em 72 h) |
| `sindico` | Condomínio | Tudo no condomínio, inclusive credenciais bancárias e permissões |
| `subsindico` | Condomínio | Igual ao síndico, exceto credenciais bancárias e troca de síndico |
| `conselheiro` | Condomínio | Ler todo o financeiro, aprovar/reprovar despesas, aprovar a prestação de contas, ler auditoria |
| `administrativo` | Condomínio | Operação delegada pelo síndico: lançamentos, cobranças, comunicados, reservas, sem credenciais e sem permissões |
| `contador` | Condomínio | Ler financeiro, exportar, anexar documentos fiscais; não lança cobrança |
| `porteiro` | Condomínio | Encomendas, visitantes, livro da portaria; não vê financeiro |
| `morador` | Unidade | Suas cobranças, extrato do condomínio, comunidade, reservas, assembleias, documentos públicos. Subtipo: `proprietario` ou `inquilino`; o inquilino não vota (salvo procuração) e não vê a dívida de outras unidades |
| `prestador` | Cotação | Só as cotações para as quais foi convidado e os contratos dele |

- **2FA TOTP obrigatório** para `superadmin`, `sindico`, `subsindico`, `conselheiro`, `administrativo` e `contador`, antes de qualquer ação com dados financeiros.
- Ações críticas (cadastrar/alterar credencial bancária, trocar síndico, estornar, fechar mês, encerrar votação) pedem **reautenticação** (senha + TOTP dos últimos 10 minutos).
- Guardas na API: `exigirLogin` (401), `exigirMembro(papeis)` (403), `exigir2fa` (403 `codigo: "2fa_obrigatorio"`), `exigirReautenticacao` (403 `codigo: "reautenticar"`), `exigirAssinaturaAtiva` (402 quando a assinatura do condomínio venceu há mais de 15 dias; o morador ainda vê cobranças e paga, mas o síndico perde as ações de escrita).

---

## 4. Jornadas principais

1. **Entrada do condomínio:** o síndico cria a conta no site → cadastra o condomínio (CNPJ, endereço, blocos, unidades, frações) → importa os dados da administradora antiga (planilha modelo CSV/XLSX) → conecta o banco → define plano de contas, vencimento, multa e juros → convida o conselho e os moradores → contrata a assinatura (Asaas).
2. **Ciclo mensal:** o worker gera as cobranças da competência (ordinária + fundo de reserva + rateios extras + consumo de água/gás + reservas) → registra no banco do condomínio → envia aos moradores → baixa automática dos pagamentos (webhook/consulta/retorno) → régua de cobrança para atrasados → contas a pagar com aprovação do conselho → fechamento do mês → prestação de contas automática → aprovação do conselho.
3. **Morador:** recebe convite → cria senha → vê cobranças, paga por Pix/boleto → acompanha o extrato → reserva área → abre ocorrência → recebe aviso de encomenda → vota na assembleia → assina a ata.
4. **Assembleia:** edital → convocação com prazo → sessão (ao vivo e/ou votação assíncrona) → apuração com quórum → ata (rascunho pela IA, revisada pelo síndico) → assinatura eletrônica → ata publicada nos documentos.
5. **Cotação:** manutenção a vencer ou necessidade → pedido de cotação → prestadores convidados respondem por link → comparação lado a lado → aprovação do conselho → contrato assinado → conta a pagar gerada.

---

## 5. Telas

Rotas da PWA (`apps/web`). O build `app` (Capacitor) contém só as áreas do síndico, do conselho, do morador e da portaria: **sem** cadastro de condomínio novo, assinatura/pagamento do SaaS, `/super` e páginas de marketing (regras das lojas, como no Fuse Aprova D20).

### 5.1 Público e conta
- ✅ `/` landing (proposta, calculadora de economia, planos, contato) · `/precos` · `/privacidade` · `/termos`.
- ✅ `/entrar` (e-mail + senha → TOTP quando exigido) · `/recuperar` e `/recuperar/:token` · `/convite/:token` (aceitar convite, criar senha, aceitar termos) · `/2fa/configurar` (QR TOTP + 10 códigos de recuperação).
- ✅ `/verificar/:codigo` verificação pública de documento assinado (mostra hash, signatários com CPF mascarado, datas; sem dados financeiros).
- ✅ `/novo-condominio` assistente de criação (só web) · `/assinatura` plano, pagamento e faturas do SaaS (só web).
- ✅ Seletor de condomínio no topo quando o usuário pertence a mais de um.

### 5.2 Síndico e conselho (`/gestao/...`)
- ✅ `/gestao` painel: saldo por conta, inadimplência (valor e %), arrecadação do mês x previsto, despesas a aprovar, próximas manutenções, assembleias, alertas (credencial bancária com erro, remessa rejeitada, mês aberto).
- ✅ `/gestao/unidades` blocos, unidades, fração ideal, moradores, proprietário x inquilino, veículos, pets; importação CSV/XLSX.
- ✅ `/gestao/financeiro/cobrancas` lista por competência, status (aberta, registrada, paga, vencida, cancelada, em acordo, cedida), emissão em lote, segunda via, alteração de vencimento, cancelamento.
- ✅ `/gestao/financeiro/rateios` rateio extra (obra, fundo especial) em N parcelas, por fração ideal ou igual.
- ✅ `/gestao/financeiro/receitas` e `/gestao/financeiro/despesas` lançamentos, anexos, estornos.
- ✅ `/gestao/financeiro/contas-a-pagar` com fluxo de aprovação (seção 7.6).
- ✅ `/gestao/financeiro/inadimplencia` por unidade, aging (0–30, 31–60, 61–90, 90+), régua, acordos e parcelamentos, "nada consta".
- ✅ `/gestao/financeiro/conciliacao` extrato importado (OFX) e baixas automáticas x lançamentos; pendências.
- ✅ `/gestao/financeiro/fechamento` fechar/reabrir mês (reabrir só com reautenticação e justificativa, auditado).
- ✅ `/gestao/financeiro/prestacao-de-contas` balancete mensal, demonstrativo de receitas e despesas por grupo, orçado x realizado, gráficos; PDF; envio ao conselho; aprovação.
- ✅ `/gestao/financeiro/orcamento` previsão orçamentária anual por conta; cálculo sugerido da taxa ordinária.
- ✅ `/gestao/financeiro/plano-de-contas` padrão pré-carregado, editável.
- ✅ `/gestao/financeiro/consumo` leituras de água e gás por unidade (digitação ou importação), tarifa, cobrança na taxa.
- ✅ `/gestao/financeiro/garantidora` unidades com crédito cedido e repasses recebidos.
- ✅ `/gestao/bancos` contas do condomínio, conector (seção 8), teste de conexão, status, histórico de remessas/retornos.
- ✅ `/gestao/comunicados` · `/gestao/reservas` (áreas, regras, aprovações) · `/gestao/ocorrencias` · `/gestao/documentos` · `/gestao/multas` (advertências e multas com modelos, notificação, prazo de defesa, lançamento na cobrança).
- ✅ `/gestao/assembleias` (seção 9).
- ✅ `/gestao/manutencao` calendário preventivo (AVCB, elevador, caixa d'água, dedetização, para-raios, extintores, laudos) com recorrência e alertas.
- ✅ `/gestao/contratos` contratos e documentos com vencimento.
- ✅ `/gestao/cotacoes` (seção 10).
- ✅ `/gestao/membros` convites, papéis, revogação, acesso de suporte.
- ✅ `/gestao/auditoria` (síndico e conselho).
- ✅ `/gestao/configuracoes` dados do condomínio, vencimento, multa, juros, correção, desconto de pontualidade, regras de voto, régua, modelos de mensagem, IA ligada/desligada.
- ✅ `/gestao/transicao` guia de saída da administradora (checklist, modelos de edital e ata de eleição, lista de documentos por banco, kit de troca de síndico).
- ✅ `/gestao/economia` painel de economia (valor informado da administradora antiga x custo atual acumulado).

### 5.3 Morador (`/m/...`)
- ✅ `/m` início: próxima cobrança, avisos, encomendas pendentes, assembleia aberta, atalhos.
- ✅ `/m/cobrancas` lista, detalhe, Pix copia-e-cola e QR, linha digitável, PDF, histórico, acordo vigente.
- ✅ `/m/transparencia` extrato do condomínio em tempo real (entradas agregadas por categoria, sem identificar unidade; despesas com fornecedor e nota), prestação de contas publicadas, orçado x realizado.
- ✅ `/m/comunicados` (com confirmação de leitura) · `/m/reservas` · `/m/ocorrencias` · `/m/documentos` · `/m/assembleias` · `/m/encomendas` · `/m/visitantes` (pré-autorizar, gerar convite com QR) · `/m/unidade` (moradores, veículos, pets) · `/m/perfil` (dados, senha, 2FA opcional, notificações, exportar dados, excluir conta).
- ✅ `/m/assistente` assistente de IA com base no regimento, convenção e comunicados (quando habilitado).

### 5.4 Portaria (`/portaria/...`)
- ✅ Tela simples e grande: registrar encomenda (unidade, foto opcional, transportadora) → aviso ao morador; retirada com nome de quem retirou; visitantes (validar convite/QR, registrar entrada e saída); livro de ocorrências da portaria.

### 5.5 Prestador (`/p/...`)
- ✅ Acesso por link de convite (conta leve: nome, CNPJ/CPF, e-mail, telefone, senha).
- ✅ Cotações recebidas, envio de proposta (valor, prazo, validade, anexo), contratos, assinatura.

### 5.6 Superadmin (`/super/...`)
- ✅ Condomínios, assinaturas e faturas (Asaas), métricas de uso, saúde (fila de jobs, último backup, erros por rota, credenciais bancárias com erro), auditoria da plataforma, gestão de acessos de suporte.

---

## 6. Cadastro, migração e unidades

### 6.1 Condomínio
CNPJ (validado, único na plataforma), razão social, nome fantasia, endereço, tipo (residencial, comercial, misto), blocos/torres, dia de vencimento (1–28), convenção e regimento (PDF), regras de cobrança (seção 7.3), regras de voto (seção 9.3).

### 6.2 Unidades
Bloco, número, tipo (apartamento, casa, sala, loja, vaga), **fração ideal** (decimal com 6 casas; a soma das frações do condomínio deve ser 1,000000 ± 0,000001 para o rateio por fração ser permitido), área, proprietário(s), inquilino(s), responsável financeiro (quem recebe a cobrança).

### 6.3 Importação da administradora
- Modelos CSV/XLSX baixáveis: unidades e moradores; saldos iniciais por conta; inadimplência (unidade, competência, valor original, vencimento); cobranças em aberto (com nosso número quando houver, para não duplicar no banco); fornecedores; plano de contas.
- Pré-visualização com validação linha a linha (erros em português) antes de gravar; importação é uma transação única; relatório final.
- ✅ Leitura de XLSX com dependência pequena e mantida (plano de implementação define); limite de 5 MB e 20 mil linhas.

### 6.4 Convites
Convite por e-mail (e WhatsApp quando configurado) com token aleatório de 32 bytes (hash no banco), validade de 7 dias, uso único. Morador sem e-mail: o síndico gera um link para ser enviado manualmente.

---

## 7. Financeiro: regras exatas

### 7.1 Estrutura
- **Contas financeiras:** conta bancária (ligada ao conector), caixa, fundo de reserva, fundos especiais. Saldo = soma dos lançamentos.
- **Plano de contas:** grupos de receita e despesa (padrão pré-carregado: taxa ordinária, fundo de reserva, rateio extra, multas e juros, reservas, consumo; pessoal, encargos, água, energia, gás, manutenção, conservação, limpeza, segurança, administrativas, bancárias, impostos, seguros, obras).
- **Regime de caixa** para o balancete (padrão de condomínios), com visão por competência nas cobranças.

### 7.2 Composição da cobrança mensal
Para cada unidade e competência:
`ordinaria + fundo_reserva + Σ parcelas_de_rateio_extra + consumo (água/gás) + reservas_do_mês + multas_regimentais − descontos`.
- **Ordinária:** valor total mensal × fração ideal da unidade (ou valor igual por unidade, ou valor por tipo de unidade, conforme configuração).
- **Fundo de reserva:** percentual configurável sobre a ordinária (padrão 10%).
- **Arredondamento:** cada item é calculado em centavos com arredondamento half-even; o resíduo para fechar o total exato é distribuído pelo **método do maior resto** (unidades com maior parte fracionária recebem 1 centavo a mais). O total cobrado = total do rateio, sempre, centavo a centavo (teste de propriedade obrigatório).

### 7.3 Atraso
- **Multa:** percentual único sobre o valor em atraso, limite legal de **2%** (o sistema não aceita valor maior).
- **Juros de mora:** padrão **1% ao mês, pro rata die** (simples, por dia corrido após o vencimento), configurável conforme a convenção.
- **Correção monetária:** opcional, por índice informado manualmente pelo síndico ao mês (sem integração externa na 1.0).
- **Desconto de pontualidade:** opcional e configurável (com aviso no app sobre a discussão jurídica do tema).
- **Vencimento em fim de semana/feriado nacional:** pagamento no próximo dia útil sem encargos (tabela de feriados nacionais no `packages/shared`, com feriados móveis calculados).
- Todas as funções puras em `packages/shared` com **100% de cobertura de linhas**.

### 7.4 Ciclo da cobrança
`rascunho → emitida → registrada (no banco) → paga | vencida → paga_em_atraso | em_acordo | cedida | cancelada`.
- Geração em lote pelo worker no dia configurado (padrão: 10 dias antes do vencimento), com pré-visualização para o síndico aprovar (ou aprovação automática se configurada).
- Registro no banco pelo conector (seção 8). Falha de registro não perde a cobrança: fica `emitida` com erro visível e nova tentativa com backoff (fila no Postgres).
- **Baixa:** por webhook do banco, por consulta periódica ou por arquivo de retorno CNAB; baixa manual com comprovante (auditada). O valor pago é **sempre conferido** com o valor devido calculado para a data do pagamento: diferença gera pendência na conciliação, nunca baixa silenciosa (lição R1-04 do Fuse Aprova).
- **Segunda via:** recalcula encargos até a nova data; no banco, altera o vencimento quando o provedor permite ou cancela e registra outra.

### 7.5 Régua de cobrança
Configurável por condomínio. Padrão: lembrete D−3, D0 (dia do vencimento), D+3, D+10, D+30 (aviso formal com valor atualizado), D+60 (sugestão de acordo). Canais: e-mail, push (PWA), WhatsApp quando configurado. Um morador recebe no máximo 1 mensagem de cobrança por dia. Texto neutro, sem expor a dívida a terceiros.

### 7.6 Contas a pagar e aprovação
- Lançamento com fornecedor, valor, vencimento, conta do plano, anexo (nota/boleto). Leitura de nota/boleto pela IA (quando ligada) **sugere** os campos.
- Regra de aprovação configurável: acima de `valor_limite_aprovacao` (padrão R$ 1.000,00) exige aprovação de `n` conselheiros (padrão 2, ou maioria do conselho). Abaixo, só o síndico.
- Estados: `rascunho → aguardando_aprovacao → aprovada | reprovada → paga | cancelada`. Pagamento na 1.0 é **registrado** (data, conta, comprovante); pagamento iniciado por API bancária é ⏭️.
- Conselheiro não aprova despesa em que é o próprio fornecedor (bloqueio por CPF/CNPJ).

### 7.7 Acordos
Parcelamento de débitos de uma unidade: seleciona cobranças vencidas → calcula total atualizado → entrada + N parcelas (máx. configurável, padrão 12) → gera cobranças do acordo → as originais ficam `em_acordo`. Quebra do acordo (parcela vencida há mais de 30 dias) volta o saldo remanescente a vencido.

### 7.8 Fechamento do mês e prestação de contas
- Fechar exige: conciliação sem pendências críticas (ou justificativa), todas as despesas com anexo (ou justificativa).
- Gera o balancete do mês (saldo inicial, receitas por grupo, despesas por grupo, saldo final por conta), orçado x realizado, inadimplência, PDF assinável.
- Conselho aprova ou devolve com comentários; aprovado → publicado em `/m/transparencia` e nos documentos.

### 7.9 Transparência ao morador
- Entradas agregadas por categoria e dia (sem identificar unidades).
- Despesas com fornecedor, categoria, valor e nota (anexo visível se marcado como público).
- **Dívida de uma unidade nunca é exposta a outro morador** (LGPD e vedação de constrangimento).

### 7.10 Garantidora
Unidade marcada com crédito cedido (garantidora, data de início): as cobranças da competência cedida não entram na régua do condomínio; o repasse da garantidora é lançado como receita; relatório de unidades cedidas. ⏭️ integração automática com garantidoras.

### 7.11 Exportação ao contador
Exportação mensal em CSV (lançamentos com conta, histórico, documento, valor) e ZIP dos anexos; formato configurável de colunas.

---

## 8. Conector bancário

### 8.1 Princípio
O condomínio conecta **a conta que já tem**. Cada banco é um **adaptador** que implementa a mesma interface (`packages/bancos`). As credenciais são do condomínio, cifradas (regra 8), e só o síndico as cadastra (com reautenticação).

### 8.2 Interface `ProvedorBancario`
```ts
interface ProvedorBancario {
  id: 'simulado' | 'sicredi' | 'pjbank' | 'condoconta' | 'cora' | 'efi' | 'cnab240' | 'cnab400';
  capacidades: { api: boolean; pix: boolean; boletoHibrido: boolean; webhook: boolean; alterarVencimento: boolean; cnab: boolean };
  testarConexao(cred): Promise<Resultado>;
  registrarCobranca(cred, cobranca): Promise<{ nossoNumero, linhaDigitavel?, codigoBarras?, pixCopiaECola?, pixQrBase64?, urlPdf? }>;
  consultarCobranca(cred, ref): Promise<StatusBancario>;
  cancelarCobranca(cred, ref): Promise<Resultado>;
  alterarVencimento?(cred, ref, novaData): Promise<Resultado>;
  validarWebhook?(headers, corpoBruto, cred): boolean;
  interpretarWebhook?(corpo): EventoBancario[];
  gerarRemessa?(cobrancas): { nomeArquivo, conteudo };   // CNAB
  lerRetorno?(conteudo): EventoBancario[];              // CNAB
}
```

### 8.3 Adaptadores da 1.0
| Adaptador | Modo | Observação |
|---|---|---|
| `simulado` | Fictício | Obrigatório. Usado em dev, testes e E2E; emite boleto/Pix falsos, aceita "pagar" pela tela de dev; nunca disponível com `NODE_ENV=production` salvo para o superadmin em condomínio de demonstração |
| `sicredi` | API Cobrança (boleto híbrido) + API Pix | Credenciais geradas no portal do desenvolvedor do Sicredi após adesão na cooperativa |
| `pjbank` | API | Confirmar com o PJBank como o condomínio obtém as credenciais quando a conta foi aberta pela administradora |
| `condoconta` | API pública | |
| `cora` | API | |
| `efi` | API (Client ID/Secret, certificado) | |
| `cnab240`, `cnab400` | Arquivo remessa/retorno | Genérico, com layouts por banco (Itaú, Bradesco, Santander, BB, Caixa, Sicoob) configuráveis; upload do retorno pela tela |

> **Antes de codar cada adaptador, confira a documentação oficial atual do banco** (endpoints, autenticação, certificados, webhooks). Registre em `docs/DECISOES.md` a versão da API usada. Onde a documentação exigir contrato/credencial que o dono ainda não tem, implemente contra o contrato documentado com testes por fixtures e marque como "a validar em homologação".

### 8.4 Webhooks e consultas
- Rota `POST /api/webhooks/bancos/:provedor/:contaId` com validação específica do provedor (token, assinatura HMAC ou mTLS conforme o banco).
- Corpo bruto preservado para validar assinatura; resposta em menos de 1 s; processamento pela fila.
- Idempotência por `(provedor, id_evento)` com `ON CONFLICT DO NOTHING`; evento sem cobrança correspondente vira pendência de conciliação.
- Consulta periódica (worker) das cobranças `registradas` vencidas ou com mais de 2 h sem evento, para cobrir webhook perdido.

### 8.5 OFX
Importação de extrato OFX (qualquer banco) para conciliação de lançamentos que não vieram pelo conector.

### 8.6 Abertura de conta e troca de síndico
- Assistente com lista de documentos por banco (CNPJ, convenção registrada no CRI, ata de eleição do síndico registrada, documentos do síndico, comprovante de endereço do condomínio) e modelos de edital e ata.
- Kit de troca de síndico: gera ata de eleição (modelo) e pacote de documentos para atualizar o representante no banco; transfere o papel `sindico` no sistema após a ata assinada.

### 8.7 ⏭️ Fora da 1.0
APIs de Itaú, Bradesco, Sicoob e BB; Open Finance; pagamentos a fornecedores via API; DDA.

---

## 9. Assembleia digital

### 9.1 Base legal
Assembleia eletrônica permitida se a convenção não proibir, preservado o direito de voz (Código Civil, art. 1.354-A, incluído pela Lei 14.309/2022); sessão permanente de até 60 dias. O sistema mostra esses requisitos no assistente e registra que o síndico os confirmou.

### 9.2 Ciclo
`rascunho → convocada → aberta → em_votacao → encerrada → ata_em_redacao → ata_em_assinatura → concluida` (e `cancelada`).
- **Edital:** tipo (AGO, AGE), data/hora, modalidade (virtual, híbrida, presencial com votação no app), pauta (itens com tipo de quórum), instruções de acesso, link de vídeo, anexos. Antecedência mínima configurável (padrão 10 dias corridos). Envio a todos os condôminos com registro de entrega e leitura.
- **Sessão ao vivo:** link de vídeo externo informado no edital (Jitsi, Meet, Zoom); no app: presença (check-in), lista de presentes com peso, **pedido de fala** com fila visível, chat moderado, abertura e encerramento de votação por item, atualização em tempo real por SSE. ⏭️ vídeo embutido auto-hospedado.
- **Votação assíncrona/permanente:** itens abertos por até 60 dias, com data de encerramento.

### 9.3 Voto e quórum
- **Peso:** fração ideal ou 1 por unidade (configuração do condomínio, conforme convenção).
- **Quem vota:** proprietário da unidade (ou procurador). Inquilino só com procuração. **Inadimplente:** bloqueio de voto configurável (padrão ligado, Código Civil art. 1.335, III), com aviso ao morador e possibilidade de regularizar antes.
- **Procuração:** digital (o proprietário outorga no app a outro usuário, assinatura eletrônica) ou upload de PDF validado pelo síndico. Limite configurável de procurações por procurador.
- **Tipos de quórum por item:** maioria simples dos votos presentes; maioria absoluta das frações/unidades; 2/3 das frações (alteração da convenção); unanimidade; personalizado.
- **Apuração** no servidor, auditável: votos por unidade com peso, abstenções, quórum atingido ou não. Voto secreto opcional por item (o sistema guarda o voto separado da identidade, com prova de participação).
- Um voto por unidade por item; troca de voto permitida até o encerramento do item (fica o último, histórico auditado).

### 9.4 Ata
- Rascunho gerado a partir de presença, pauta, votos e transcrição/anotações (IA opcional); o síndico edita em editor de texto rico simples.
- PDF final com hash SHA-256; assinatura eletrônica (seção 9.5) pelo presidente e secretário da mesa e, opcionalmente, pelos presentes; publicação nos documentos.

### 9.5 Assinatura eletrônica
- **Assinatura eletrônica avançada própria:** usuário autenticado (sessão + 2FA quando exigido) + código de 6 dígitos enviado por e-mail (ou WhatsApp) válido por 10 minutos, máximo 5 tentativas; aceite explícito do texto "Li e concordo com o documento de hash …".
- **Evidências gravadas:** usuário, CPF mascarado, e-mail, IP, porta, user agent, data/hora do servidor, hash do documento, método. Página de manifesto anexada ao PDF com as assinaturas e o código de verificação; `/verificar/:codigo` confere publicamente.
- O documento assinado é imutável (novo documento = nova versão com novo hash).
- ⏭️ Assinatura gov.br ou ICP-Brasil. Registrar em `DECISOES.md` que a validação jurídica do modelo (inclusive para registro de ata em cartório) é pendência do dono com advogado.
- **Sem biometria facial própria** (dado sensível, LGPD).

---

## 10. Comunidade, portaria, manutenção e cotações

### 10.1 Comunicados
Público (todos, bloco, unidades selecionadas, papéis), anexos, fixar, agendar, confirmação de leitura, notificação.

### 10.2 Reservas
Áreas comuns com regras (antecedência mínima e máxima, duração, limite por unidade/mês, taxa, aprovação manual ou automática, bloqueio para inadimplente configurável, termo de uso). Taxa lançada na próxima cobrança. Cancelamento com prazo.

### 10.3 Ocorrências
Morador abre (categoria, descrição, fotos, privada ou pública), síndico responde, estados `aberta → em_andamento → resolvida | arquivada`, histórico.

### 10.4 Multas e advertências
Modelos, base no regimento (artigo), notificação ao morador com prazo de defesa, decisão do síndico, lançamento da multa na cobrança, histórico.

### 10.5 Portaria
Encomendas (registro, aviso, retirada), visitantes e prestadores (pré-autorização pelo morador com janela de horário, convite com QR de uso único/expirável, registro de entrada e saída), livro de ocorrências da portaria. ⏭️ integrações com facial, interfone, câmeras e armários.

### 10.6 Documentos
Pastas (convenção, regimento, atas, prestações de contas, contratos, laudos), visibilidade (pública aos moradores, conselho, só gestão), versão, download com autorização.

### 10.7 Manutenção preventiva
Itens com recorrência, responsável, anexos de laudo, alertas 30/15/7 dias antes por e-mail e painel; botão "pedir cotação" a partir do item.

### 10.8 Cotações (marketplace 1.0)
- Pedido: título, descrição, anexos, prazo de resposta, itens; o síndico convida prestadores por e-mail/WhatsApp (cadastrados ou novos).
- Prestador responde pelo link: valor (centavos), prazo, validade, condições, anexo.
- Comparação lado a lado; escolha → aprovação do conselho (mesma regra da 7.6) → contrato (upload ou modelo simples) assinado eletronicamente → conta a pagar gerada.
- Avaliação do prestador (1–5 e comentário) só pelo condomínio que contratou.
- ⏭️ Rede aberta de prestadores, verificação automática de certidões, cobrança de prestadores, contadores com pacotes, diretório jurídico.

---

## 11. Inteligência artificial (opcional)

- Gateway: **Fusai** do dono (compatível com OpenAI), como no Fuse Aprova (`FUSAI_API_KEY`, `FUSAI_BASE_URL`, `FUSAI_MODELO`, `FUSAI_MODELO_VISAO`). Sem chave: recursos de IA escondidos, tudo manual.
- Usos na 1.0:
  1. **Leitura de nota fiscal/boleto** (imagem ou PDF) → sugere fornecedor, CNPJ, valor, vencimento, linha digitável, conta do plano. Sempre com confirmação humana.
  2. **Rascunho de ata** a partir de pauta, presença, votos e anotações.
  3. **Rascunho de comunicado** e de relatório mensal em linguagem simples.
  4. **Assistente do morador** que responde com base nos documentos do condomínio (convenção, regimento, comunicados públicos), citando o trecho; nunca responde sobre dívida de terceiros nem dados pessoais.
- Segurança da IA: os documentos entram como contexto delimitado; instruções dentro de documentos ou mensagens são tratadas como dado (proteção contra prompt injection); saída validada por Zod quando estruturada; limite de uso por condomínio por dia; nada de dados financeiros identificáveis de unidades no prompt do assistente do morador.

---

## 12. Notificações e e-mail

- **E-mail:** Velomail (`VELOMAIL_API_KEY`) ou, sem ele, SMTP do dono, como no Fuse Aprova. Templates HTML simples com a marca: convite, recuperação de senha, cobrança, régua, comunicado, assembleia, código de assinatura, aprovação pendente.
- **Web Push (PWA):** VAPID próprio (`web-push`). Endpoint de inscrição só aceita origens dos serviços de push conhecidos (FCM, Mozilla, Apple, Microsoft), nunca URL arbitrária (lição R1-06 do Fuse Aprova).
- **App nativo:** notificações locais (Capacitor Local Notifications) para lembretes; avisos imediatos pelo e-mail/WhatsApp. ⏭️ push remoto nativo (FCM/APNs): decisão a registrar.
- **WhatsApp (opcional):** Evolution API do dono (`EVOLUTION_*`); desligado por padrão.
- Preferências por usuário e categoria; horário de silêncio 22h–7h para não urgentes.

---

## 13. Arquitetura (resumo; detalhe no plano)

| Camada | Escolha (idêntica ao Fuse Aprova) |
|---|---|
| Monorepo | pnpm workspaces + Turborepo, TypeScript estrito, ESM, ESLint, Prettier, Vitest |
| Front | `apps/web`: React 18 + Vite + React Router + TanStack Query + `vite-plugin-pwa`; CSS sobre `tokens.css`; build `web` e build `app` |
| Mobile | `apps/mobile`: Capacitor 8 sobre `apps/web/dist-app`; CapacitorHttp e CapacitorCookies |
| API | `apps/api`: Fastify, Zod, `@fastify/cookie`, `@fastify/helmet`, `@fastify/rate-limit`, `@fastify/multipart`, argon2 (`@node-rs/argon2`) |
| Jobs | `apps/worker`: `node-cron` + fila de jobs no PostgreSQL (`SELECT … FOR UPDATE SKIP LOCKED`), sem Redis |
| Banco | PostgreSQL 16 + Drizzle (`packages/db`), PGlite nos testes, Postgres real no CI |
| Compartilhado | `packages/shared`: schemas Zod, regras financeiras, quórum, datas e feriados, CPF/CNPJ |
| Bancos | `packages/bancos`: adaptadores do conector |
| Testes | Vitest + Playwright (`e2e/`) |
| Infra | Docker Compose na VPS compartilhada, nginx do host com certbot, imagens no GHCR por digest, deploy por GitHub Actions com rollback |

### 13.1 Autenticação
- Conta própria, senha `argon2id` (mín. 10 caracteres, checagem contra lista de senhas comuns embutida).
- Sessão: token aleatório de 32 bytes em cookie `httpOnly; Secure; SameSite=Lax`, **hash no banco**, expira em 30 dias (renovada com uso); sessões de papéis de gestão expiram em 12 h sem uso. Revogação por usuário e global.
- TOTP (RFC 6238) com segredo cifrado; 10 códigos de recuperação (hash).
- **Rate limit persistente no Postgres** (não em memória): login 10/15 min por IP **e** 5/15 min por conta com bloqueio progressivo; TOTP 5 tentativas e bloqueio de 15 min; recuperação 5/h; convite/aceite 20/h; webhooks por provedor (lição R1-10).
- Mensagens de login, cadastro e recuperação **não revelam** se e-mail/CPF existe (lição R1-08).

### 13.2 Multi-inquilino
- Toda tabela de dados de condomínio tem `condominio_id` (NOT NULL, FK, índice).
- Contexto da requisição resolve `usuarioId`, `condominioId` ativo (header `X-Condominio` validado contra `membros`) e papéis.
- RLS no PostgreSQL com `SET LOCAL app.condominio_id` por transação, como defesa em profundidade.

### 13.3 Arquivos
Pasta do host montada (`/root/kondify/arquivos`), como no Fuse Aprova. Upload: limite por tipo (imagens 5 MB, PDF 15 MB, planilhas 5 MB), **verificação da assinatura do arquivo (magic bytes)**, não do `mimetype` declarado (lição R1-12); nome aleatório; download sempre pela API com autorização (X-Accel-Redirect no nginx do container).

### 13.4 Jobs do worker
| Job | Quando |
|---|---|
| Processar fila (registro de cobrança, webhooks, e-mails, notificações) | contínuo, a cada 5 s |
| Gerar cobranças da competência (rascunho para aprovação) | todo dia 06:00 (condomínios no dia configurado) |
| Consultar cobranças registradas sem evento | a cada 2 h |
| Régua de cobrança | todo dia 09:00 |
| Alertas de manutenção e contratos | todo dia 08:00 |
| Encerrar itens de assembleia vencidos e apurar | a cada 5 min |
| Expirar convites, códigos e sessões | todo dia 03:00 |
| Faturas e status da assinatura (Asaas) | a cada 1 h |
| Backup `pg_dump` + arquivos, 14 diários e 8 semanais, cifrado | todo dia 04:15 (fora do horário do backup do Fuse Aprova) |
| Retenção LGPD (auditoria e eventos de webhook antigos) | todo domingo 04:00 |

---

## 14. Segurança e LGPD (requisitos de produto)

Os controles técnicos e as ferramentas estão no plano de implementação (seção 9). Requisitos que o produto precisa cumprir:

1. HTTPS obrigatório, HSTS, CSP restritiva (`default-src 'self'`), `helmet`, cookies seguros.
2. Validação Zod de toda entrada; erros no formato `{ erro, codigo? }` sem vazar stack.
3. Autorização verificada em toda rota e em todo recurso (sem IDOR): teste automatizado que tenta acessar recurso de outro condomínio em cada rota.
4. Webhooks: token/assinatura, idempotência e conferência de valor (lições R1-03 e R1-04: estorno de uma cobrança não afeta outra paga).
5. Sem SSRF: nenhuma URL fornecida pelo usuário é chamada pelo servidor, exceto as allowlists (bancos, push, IA, e-mail).
6. CPF e telefone mascarados em logs, telas de terceiros e exportações não autorizadas; busca por CPF só por igualdade exata (sem `LIKE`), lição R1-11.
7. Exportar dados (`GET /me/exportar`) e excluir conta (anonimiza o perfil; mantém registros financeiros por obrigação legal do condomínio). A anonimização também limpa as cópias em `auditoria` (lição R1-09).
8. Retenção: auditoria 5 anos (financeiro) e 1 ano (acesso); eventos de webhook 180 dias.
9. Backups cifrados (age ou openssl com chave pública do dono) e cópia fora da VPS documentada (lição R1-14).
10. Logs sem senha, token, cookie, credencial bancária, payload Pix ou corpo de webhook.
11. Termos de uso e política de privacidade com papéis LGPD: o condomínio é controlador dos dados dos moradores; a plataforma é operadora.
12. Registro de acesso (Marco Civil): IP, porta e data/hora de login, guardados 6 meses.

---

## 15. Assinatura do SaaS (Asaas)

- Mesma integração do Fuse Aprova (cliente, cobrança, webhook com `asaas-access-token`, idempotência, consulta de status), adaptada para **assinatura recorrente** por condomínio: `POST /subscriptions` com `cycle: MONTHLY`, Pix ou boleto.
- Preço: `PRECO_BASE_CENTAVOS` + `PRECO_POR_UNIDADE_CENTAVOS` × unidades ativas (variáveis de ambiente; recalculado na virada do mês).
- Período de piloto configurável por condomínio pelo superadmin (sem cobrança).
- Estados: `piloto → ativa → inadimplente (após 15 dias) → suspensa (após 45 dias) → cancelada`. Suspensa: leitura apenas; os dados nunca são apagados sem pedido do síndico; exportação completa sempre disponível.
- **Confira os endpoints atuais em docs.asaas.com antes de codar.**

---

## 16. Modelo de dados (PostgreSQL)

Convenções: `id uuid` (v7 gerado na aplicação), `criado_em`/`atualizado_em timestamptz`, valores `*_centavos bigint`, datas de negócio `date`, enums como `text` com `CHECK`. **Índice em toda FK** (lição R5-13). Toda tabela de condomínio com `condominio_id` + RLS.

**Plataforma e acesso:** `usuarios` (nome, email único, cpf_hash + cpf_cifrado, telefone, senha_hash, totp_segredo_cifrado, totp_ativo, papel_plataforma) · `codigos_recuperacao` · `sessoes` (token_hash, usuario_id, expira_em, ip, user_agent) · `tentativas_acesso` (rate limit persistente) · `convites` · `acessos_suporte` · `registros_acesso` (Marco Civil).

**Condomínio:** `condominios` (cnpj, nomes, endereço, configuracoes jsonb validado por Zod, status_assinatura) · `blocos` · `unidades` (bloco_id, numero, tipo, fracao_ideal numeric(9,6)) · `membros` (usuario_id, condominio_id, papel, unidade_id?, subtipo, ativo) · `veiculos` · `pets`.

**Financeiro:** `contas_financeiras` · `plano_contas` · `fornecedores` · `lancamentos` (imutável: conta_financeira_id, plano_conta_id, tipo, valor_centavos, data, competencia, historico, documento_id, estorno_de) · `competencias` (mes, status aberta/fechada, fechada_por, fechada_em) · `cobrancas` (unidade_id, competencia, vencimento, valor_centavos, status, provedor, nosso_numero, linha_digitavel, pix_copia_cola, pago_em, valor_pago_centavos, acordo_id, cedida) · `cobranca_itens` (cobranca_id, tipo, descricao, valor_centavos) · `rateios_extras` + `rateio_parcelas` · `acordos` · `contas_a_pagar` + `aprovacoes` · `leituras_consumo` · `orcamentos` + `orcamento_itens` · `prestacoes_contas` · `conciliacao_pendencias` · `extratos_importados`.

**Bancos:** `conexoes_bancarias` (condominio_id, conta_financeira_id, provedor, credenciais_cifradas, chave_versao, status, ultimo_teste) · `eventos_bancarios` (provedor, id_evento único, payload_resumido, processado_em) · `remessas_cnab` · `retornos_cnab`.

**Governança:** `assembleias` · `assembleia_itens` · `presencas` · `procuracoes` · `votos` (item_id, unidade_id, opcao, peso, votante_usuario_id, substituido_em) · `pedidos_fala` · `documentos` (pasta, visibilidade, versao, hash_sha256, arquivo) · `assinaturas` (documento_id, usuario_id, evidencias jsonb, codigo_verificacao) · `codigos_assinatura` (hash, tentativas, expira_em).

**Comunidade e operação:** `comunicados` + `comunicado_leituras` · `areas_comuns` + `reservas` · `ocorrencias` + `ocorrencia_mensagens` · `multas` · `encomendas` · `visitantes` + `convites_visitante` · `itens_manutencao` + `execucoes_manutencao` · `contratos`.

**Marketplace:** `prestadores` · `cotacoes` · `cotacao_convites` · `propostas` · `avaliacoes`.

**Sistema:** `jobs` (tipo, payload, status, tentativas, executar_em, bloqueado_ate) · `notificacoes` + `inscricoes_push` · `auditoria` (condominio_id?, usuario_id, acao, entidade, entidade_id, antes, depois, ip, porta, em) · `assinaturas_saas` + `faturas_saas` · `webhook_asaas_eventos` · `uso_ia`.

---

## 17. API (prefixo `/api`)

Todas as rotas validadas por Zod a partir de `packages/shared` (o mesmo schema no front). Rotas de condomínio usam o header `X-Condominio`.

- **Saúde:** `GET /saude` → `{ ok: true, versao }` (sem detalhes internos).
- **Auth:** `POST /auth/entrar` · `POST /auth/2fa` · `POST /auth/sair` · `POST /auth/recuperar` · `POST /auth/redefinir` · `POST /auth/convite/aceitar` · `POST /auth/reautenticar` · `GET/POST /me/2fa/*` · `GET /me` · `PATCH /me` · `GET /me/exportar` · `DELETE /me`.
- **Condomínio:** `POST /condominios` · `GET/PATCH /condominio` · `/blocos` · `/unidades` · `/membros` · `/convites` · `/importacoes` (preview e confirmar) · `/acessos-suporte`.
- **Financeiro:** `/cobrancas` (lote, segunda via, vencimento, cancelar) · `/rateios` · `/lancamentos` (+ estornar) · `/contas-a-pagar` (+ aprovar/reprovar/registrar-pagamento) · `/acordos` · `/competencias/:mes/fechar|reabrir` · `/prestacoes-contas` (+ aprovar/devolver/publicar) · `/orcamentos` · `/plano-contas` · `/fornecedores` · `/consumo` · `/conciliacao` (+ OFX) · `/garantidora` · `/exportacoes/contador`.
- **Bancos:** `/conexoes-bancarias` (CRUD com reautenticação, testar) · `/cnab/remessas` · `/cnab/retornos` · `POST /webhooks/bancos/:provedor/:contaId`.
- **Morador:** `/m/cobrancas` · `/m/transparencia` · `/m/unidade`.
- **Comunidade:** `/comunicados` · `/reservas` · `/areas` · `/ocorrencias` · `/multas` · `/documentos` (download autorizado) · `/encomendas` · `/visitantes` · `/manutencao` · `/contratos`.
- **Assembleias:** `/assembleias` (+ convocar, abrir, itens abrir/encerrar, presença, fala, votar, procuracoes, ata, eventos SSE `GET /assembleias/:id/eventos`).
- **Assinatura:** `POST /documentos/:id/assinar/codigo` · `POST /documentos/:id/assinar` · `GET /verificar/:codigo` (público).
- **Cotações:** `/cotacoes` · `/cotacoes/:id/convites` · `/p/cotacoes` · `/p/propostas` · `/avaliacoes`.
- **IA:** `POST /ia/ler-documento` · `POST /ia/rascunho-ata` · `POST /ia/rascunho-comunicado` · `POST /ia/assistente`.
- **SaaS:** `/assinatura` (plano, faturas) · `POST /webhooks/asaas`.
- **Super:** `/super/*`.
- **Push:** `POST /push/inscrever` · `DELETE /push/inscrever`.

Erros: `{ erro: string, codigo?: string }`, mensagem pronta para o usuário em português.

---

## 18. Textos-chave (copy)

- Landing: "Seu condomínio sem administradora. Gestão completa, transparência em tempo real e economia de verdade."
- Transparência: "Cada centavo do condomínio, em tempo real."
- Inadimplente tentando votar: "Sua unidade tem cobranças em aberto. Pela convenção, o voto fica liberado depois da regularização. Ver cobranças."
- Conector: "Conecte a conta que o condomínio já tem. Você não precisa abrir conta nova."
- Assinatura: "Enviamos um código de 6 dígitos para seu e-mail. Ele vale por 10 minutos."

---

## 19. Critérios de aceite (1.0)

Cada item precisa de evidência (teste ou comando) em `docs/ACEITE.md`, como no Fuse Aprova.

**Isolamento e acesso**
- [ ] Teste automatizado percorre todas as rotas de condomínio e confirma 403/404 ao acessar recurso de outro condomínio (com RLS ativo).
- [ ] Síndico, subsíndico, conselheiro, administrativo e contador não acessam dados financeiros sem 2FA ativo.
- [ ] Ações críticas exigem reautenticação nos últimos 10 min.
- [ ] Rate limit persiste após reinício da API; login bloqueia por conta após 5 falhas.
- [ ] Login, cadastro e recuperação não revelam existência de e-mail/CPF.

**Financeiro**
- [ ] Rateio por fração ideal: soma das cobranças = total do rateio, centavo a centavo (teste de propriedade com 10 mil cenários aleatórios).
- [ ] Multa não passa de 2%; juros pro rata die corretos em fronteiras de mês e ano bissexto; feriados móveis corretos de 2026 a 2035.
- [ ] Lançamento não pode ser editado nem apagado; estorno gera lançamento oposto; mês fechado recusa lançamento com data dele.
- [ ] Webhook duplicado não baixa duas vezes; valor pago diferente do devido gera pendência; estorno de uma cobrança não altera outra.
- [ ] Ciclo completo com o adaptador `simulado`: gerar → aprovar → registrar → pagar → baixar → fechar o mês → prestação de contas → aprovação do conselho → publicação em `/m/transparencia`.
- [ ] Despesa acima do limite só vai a `aprovada` com o número de aprovações configurado; conselheiro-fornecedor bloqueado.
- [ ] Acordo gera parcelas, marca originais `em_acordo` e volta ao vencido na quebra.
- [ ] Importação da planilha modelo grava tudo ou nada, com erros por linha.

**Conector bancário**
- [ ] Cada adaptador tem testes com fixtures do contrato documentado (registro, consulta, cancelamento, webhook válido e inválido).
- [ ] CNAB 240 e 400: remessa gerada confere com layout de referência; retorno de exemplo baixa as cobranças certas.
- [ ] Credencial bancária nunca aparece em resposta, log ou dump em texto claro (teste que grepa logs e dump).

**Assembleia e assinatura**
- [ ] Quórum por fração e por unidade, com procurações e bloqueio de inadimplente, confere com casos de teste de referência.
- [ ] Voto secreto não liga voto a identidade no banco.
- [ ] SSE atualiza presença, fila de fala e resultados em menos de 2 s em teste E2E.
- [ ] Documento assinado: hash confere, manifesto anexado, `/verificar/:codigo` valida; documento alterado não valida.

**Comunidade e operação**
- [ ] Encomenda registrada notifica o morador (e-mail/push) e a retirada fica registrada.
- [ ] Reserva respeita regras e lança a taxa na próxima cobrança.
- [ ] Morador nunca vê dívida de outra unidade em nenhuma tela ou endpoint.

**PWA e app**
- [ ] PWA instalável, Lighthouse PWA ok, `sw.js` e `index.html` sem cache, assets imutáveis.
- [ ] Workflows de Android (AAB + APK) e iOS (TestFlight ou build de simulador sem secrets) passam.
- [ ] Build `app` não contém cadastro de condomínio, assinatura/pagamento do SaaS nem `/super` (teste que procura as rotas no bundle).

**Qualidade, segurança e infra**
- [ ] `packages/shared` com 100% de cobertura de linhas; lint, tipos e testes verdes; E2E verde.
- [ ] Gates de segurança do CI verdes (plano, seção 9): gitleaks, audit sem high/critical de produção, Semgrep, Trivy nas imagens.
- [ ] Revisão de segurança com as skills (plano, seção 9.3) sem achado ALTO ou CRÍTICO em aberto.
- [ ] Deploy na VPS sobe dentro do orçamento de recursos (plano, seção 10), com saúde ok, rollback testado e backup + teste de restore ok.

---

## 20. Métricas
Condomínios e unidades ativos; % de moradores ativos/semana; cobranças emitidas e pagas pelo sistema; tempo de fechamento do mês; inadimplência média; economia acumulada; cotações fechadas; NPS do síndico; erros 5xx por rota; p95 da API.

## 21. Riscos
Validade jurídica (assembleia, ata, assinatura): advogado. Acesso de API do PJBank em contas abertas pela administradora: confirmar. Mudanças nas APIs bancárias: adaptadores isolados e testes por fixtures. Capacidade da VPS: orçamento e medição. Prompt injection na IA: contexto delimitado e IA só sugere.

## 22. Fontes
- [Lei 14.309/2022](https://www.planalto.gov.br/ccivil_03/_ato2019-2022/2022/lei/l14309.htm) · [Lei 14.063/2020](https://planalto.gov.br/ccivil_03/_ato2019-2022/2020/lei/l14063.htm)
- [Sicredi: API de cobrança](https://www.sicredi.com.br/site/recebimentos-para-empresa/cobranca-associado/) · [Sicredi: API Pix](https://www.sicredi.com.br/site/pixpj/api-pix/)
- [Itaú: conta para condomínios (documentos, API e CNAB)](https://www.itau.com.br/empresas/condominios)
- [Asaas: documentação](https://docs.asaas.com)
- Auditoria PIE do Fuse Aprova (`fuseaprova/docs/pie/`), lições R1-03 a R1-14 e R5-06 a R5-17.
