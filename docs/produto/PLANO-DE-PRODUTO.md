# Kondify: plano de produto
> Gerado em 13/12/2026 a partir da auditoria FUSE e de pesquisa de mercado. Commit: 21427e5. Para implementar com o Claude Code: comece pela seção 9.

## 1. Resumo em uma página

**O que é.** Plataforma de autogestão condominial (web, PWA e apps Android/iOS por Capacitor) que deixa o condomínio dispensar a administradora: financeiro completo (rateio, cobrança, conciliação, inadimplência, prestação de contas), comunidade (comunicados, reservas, ocorrências, encomendas, visitantes), assembleia digital com ata e assinatura eletrônica, conector com o banco que o condomínio já usa e cotações com prestadores. Fonte: `docs/PLANO-DE-NEGOCIO.md` §1 e `docs/PRD.md` §5.

**Para quem.** Condomínios médios que estão saindo da administradora (fase 1), condomínios pequenos já em autogestão com planilha e WhatsApp (fase 2) e síndicos profissionais com vários condomínios (fase 3). Fonte: `docs/PLANO-DE-NEGOCIO.md` §3.

**Por que alguém pagaria.** Uma administradora cobra de 3% a 7% das despesas mensais, ou de R$ 1.500 a R$ 5.000 por mês em valor fixo ([Group Software](https://www.groupsoftware.com.br/blog/quanto-cobrar-para-administrar-condominio/)). Um software de autogestão no mercado custa de R$ 89 a R$ 899,90 por mês conforme o tamanho (seção 5.2). O Kondify promete a gestão da administradora com transparência em tempo real por uma fração do custo, e com uma garantia que poucos concorrentes têm: o dinheiro do condomínio nunca passa pela plataforma (`CLAUDE.md`, regras inegociáveis).

**Estado atual em uma frase.** No ar em www.kondify.com.br, com 27 de 30 critérios de aceite cumpridos e provados por teste (`docs/ACEITE.md`), demo com dois condomínios fictícios, mas sem preço público (`/precos` mostra "será publicada aqui", `apps/web/src/soweb/rotas.tsx`), sem cobrança testada no Asaas e sem nenhum condomínio pagante.

**Nota na matriz FUSE:** 84 (referência, classe C). Segurança 18/18, publicação 11/11; o que puxa para baixo é completude (6/15) e produto SaaS (8/12).

**Recomendação: levar ao mercado agora.** É o app do portfólio mais perto de vender. O que falta é quase todo comercial e operacional (preço, cobrança testada, backup cifrado, jurídico, lojas), não código.

**Três próximos passos.**
1. Fechar a casa: chave `age` do backup, cópia externa e rollback ensaiado (P0 da seção 4), e Asaas em sandbox ponta a ponta.
2. Publicar a página de preços com a tabela da seção 6 e ligar o funil "teste grátis de 30 dias sem cartão" ao `/novo-condominio`.
3. Rodar o piloto com 3 a 5 condomínios em transição (plano de negócio §7), com migração feita pela equipe, e transformar a economia medida em caso de venda.

## 2. Nome, marca e domínio

- **Domínio:** `kondify.com.br` com `www` (apex redireciona com 301), no DNS da Hostinger, apontando para a VPS-B 72.60.10.112 (mapa DNS da FUSE). E-mail transacional verificado no Velomail (MX, SPF, DKIM, DMARC `p=none`), conforme `docs/ESTADO-ATUAL.md` §13.
- **Nome:** fica Kondify (regra do Charles: quem tem domínio mantém o nome).
- **O nome combina?** Sim. "Kond" remete a condomínio e o sufixo "-ify" passa ideia de software e automação. É curto, pronunciável e fácil de achar. O "K" ajuda a diferenciar na busca de "condify", mas exige soletrar em conversa ("com K"). Sugestão: no material de venda, sempre escrever "Kondify, com K".
- **Pendências de marca:** registrar a marca no INPI (classe 42, software, e possivelmente 36, administração de condomínios) e reservar o nome nas lojas (plano de negócio §11, item ainda aberto). Conferir também `kondify.com` (inferido: não consultado nesta etapa, pois o .com.br já é do projeto).
- **Identidade:** petróleo e dourado em telas, e-mails, PWA e ícones (`docs/ESTADO-ATUAL.md` §13; `docs/REVISAO-LANDING.md`).

## 3. O que o produto faz hoje

Tudo abaixo está no commit 21427e5. Stack: pnpm + Turborepo, React 18 + Vite + PWA, Fastify 5, Drizzle + PostgreSQL 16 com RLS, worker com node-cron, Capacitor 8 (`CLAUDE.md`).

### 3.1 Conta, acesso e segurança
| Funcionalidade | Evidência |
|---|---|
| Login com senha, TOTP obrigatório para papéis de gestão, reautenticação de 10 min em ações críticas | `apps/api/src/servicos/auth.ts`, `totp.ts`, `sessao.ts`; testes em `apps/api/test/acesso.test.ts` (ACEITE 2, 3) |
| Rate limit persistente e bloqueio de conta após 5 falhas | `apps/api/src/servicos/ratelimit.ts`; ACEITE 4 |
| Respostas que não revelam e-mail ou CPF existente | ACEITE 5; `apps/api/test/cadastro.test.ts` |
| Isolamento entre condomínios em três camadas (guarda, repositório, RLS) testado em todas as rotas | `apps/api/test/isolamento.test.ts`; `packages/db/test/banco.test.ts` (ACEITE 1) |
| Credencial bancária cifrada, nunca em resposta, log ou dump | `apps/api/src/servicos/cripto.ts`, `bancosConexoes.ts`; ACEITE 16 |
| Auditoria do condomínio e da plataforma | `apps/api/src/servicos/auditoria.ts`; telas `apps/web/src/gestao/auditoria`, `apps/web/src/soweb/super/Auditoria.tsx` |

### 3.2 Condomínio, unidades e migração
| Funcionalidade | Evidência |
|---|---|
| Assistente de criação de condomínio (só web) | `apps/web/src/soweb/NovoCondominio.tsx` |
| Blocos, unidades, fração ideal, moradores, veículos, pets | `apps/api/src/servicos/unidades.ts`; `apps/web/src/gestao/unidades` |
| Importação CSV/XLSX da administradora, tudo ou nada, erros por linha | `apps/api/src/servicos/condominioImportacao.ts`, `condominioPlanilha.ts`; ACEITE 13 |
| Convites por e-mail com papéis | `apps/web/src/gestao/membros` |
| Guia de transição da administradora (checklist, modelos de edital e ata, documentos por banco, kit de troca de síndico) | `apps/api/src/servicos/condominioTransicao.ts`; `apps/web/src/gestao/transicao` |
| Painel de economia (administradora antiga x custo atual) | `apps/web/src/gestao/economia` |

### 3.3 Financeiro
| Funcionalidade | Evidência |
|---|---|
| Rateio por fração ideal, soma exata centavo a centavo (10 mil cenários) | `packages/shared/src/financeiro/`; ACEITE 6 |
| Multa até 2%, juros pro rata die, feriados 2026 a 2035 | ACEITE 7; `packages/shared/src/feriados` |
| Lançamento imutável, estorno por lançamento oposto, mês fechado | `packages/db` migração `0001_rls_imutabilidade`; ACEITE 8 |
| Cobranças por competência, segunda via, acordos, régua | `apps/api/src/servicos/financeiroCobrancas.ts`; ACEITE 12 |
| Contas a pagar com aprovação do conselho e bloqueio de conselheiro fornecedor | ACEITE 11 |
| Conciliação (OFX) e baixas automáticas | `apps/api/src/servicos/financeiroConciliacao.ts` |
| Fechamento, balancete, prestação de contas em PDF, aprovação pelo conselho | `financeiroBalancete.ts`, `financeiroPdf.ts`; E2E `e2e/testes/30-ciclo-financeiro.spec.ts` (ACEITE 10) |
| Exportação ao contador | `apps/api/src/servicos/financeiroExportacao.ts` |
| Transparência ao morador em tempo real, sem identificar quem deve | `apps/web/src/m/Transparencia.tsx`; ACEITE 23 |

### 3.4 Conector bancário
| Funcionalidade | Evidência |
|---|---|
| Adaptadores simulado, Sicredi, PJBank, Cora, Efí, CNAB 240/400 (Itaú, Bradesco) e CondoConta (falha fechado) | `packages/bancos/src/adaptadores/*.ts`; testes `packages/bancos/test/` (ACEITE 14, 15) |
| Webhook idempotente, valor divergente vira pendência | ACEITE 9; `apps/api/test/bancos.test.ts` |
| Efí recebe aviso em formulário com token (corrigido no piloto de 11/12) | Registro do piloto §6 e §10 |
| Remessa e retorno CNAB pelo worker | `apps/worker/src/bancosRemessa.ts`, `bancos.ts` |

### 3.5 Assembleia e assinatura
| Funcionalidade | Evidência |
|---|---|
| Edital, presença, fila de fala e resultado em tempo real (SSE < 2 s) | `apps/api/src/servicos/assembleiasEventos.ts`; E2E `20-assembleia-sse.spec.ts` (ACEITE 19) |
| Quórum por fração e por unidade, procurações, inadimplente não vota | `packages/shared/src/quorum/`; ACEITE 17 |
| Ata e assinatura eletrônica com hash, manifesto e página pública `/verificar/:codigo` | `apps/api/src/servicos/assinatura.ts`; ACEITE 20 |
| Voto secreto | **Desativado** (API 501, decisão D40); ACEITE 18 |

### 3.6 Comunidade, portaria e manutenção
Comunicados com confirmação de leitura, reservas com regras e taxa na cobrança, ocorrências, multas com defesa e anexos, documentos, encomendas com aviso, visitantes com QR, manutenção preventiva (AVCB, elevador, extintores), contratos com vencimento. Evidência: `apps/web/src/gestao/{comunicados,reservas,ocorrencias,multas,documentos,manutencao,contratos}`, `apps/web/src/portaria`, `apps/api/test/comunidade-*.test.ts` (ACEITE 21, 22).

### 3.7 Cotações e prestadores
Pedido de cotação a prestadores convidados, propostas, contrato. Área do prestador por convite (`apps/web/src/prestador`, `apps/api/src/rotas/cotacoesPrestador.ts`).

### 3.8 IA (opcional)
Assistente do morador com base em regimento, convenção e comunicados (`apps/web/src/m/Assistente.tsx`, `apps/api/src/servicos/ia.ts`), pela plataforma própria FusAI (variáveis `FUSAI_API_KEY`, `FUSAI_MODELO` em `deploy/env.modelo`). `iaLerDocumento` (ler nota fiscal) responde 501 (D54).

### 3.9 SaaS e painel do dono
Cadastro de condomínio, assinatura recorrente pelo Asaas com preço base + por unidade (`PRECO_BASE_CENTAVOS`, `PRECO_POR_UNIDADE_CENTAVOS`), estados piloto → ativa → inadimplente → suspensa (`docs/PRD.md` §15; `apps/worker/src/saasAsaas.ts`). Painel `/super` com visão geral, clientes, assinaturas, pagamentos, planos, Asaas, saúde, jobs, suporte, auditoria e administradores (`apps/web/src/soweb/super/`). Conector "Fuse Admin v1" em `/api/fuse-admin/v1` (commit 21427e5).

### 3.10 Apps, e-mail e operação
- PWA instalável (E2E `50-pwa.spec.ts`), build `app` do Capacitor sem rotas de venda (`apps/web/scripts/verificar-bundle-app.mjs`, ACEITE 26), workflows Android e iOS verdes (ACEITE 25).
- 50 modelos de e-mail com a marca (`docs/ESTADO-ATUAL.md` §14).
- Deploy só pelo GitHub Actions (`.github/workflows/deploy.yml`) com gates gitleaks, audit, Semgrep e Trivy; verificação diária do certificado (`certificado.yml`).
- Demo: Vila Serena (96 unidades) e Solar dos Ipês (20 unidades), mais de 150 contas fictícias (`docs/TESTES.md`).
- Testes: 49 arquivos na API (cerca de 715 testes), worker 157, bancos 118, web 329, E2E 8 (registro do piloto §10 e ACEITE 27).

## 4. O que falta ou está quebrado

### 4.1 P0: antes de cadastrar o primeiro condomínio real
| Item | Evidência | Dono |
|---|---|---|
| Backup sem cifra enquanto `BACKUP_CHAVE_PUBLICA` estiver vazia na VPS | ACEITE 30; `docs/ESTADO-ATUAL.md` §13 ("não cadastre dados reais") | Charles gera a chave age |
| Cópia do backup fora da VPS não agendada | ACEITE 30; `infra/backup/copia-externa.sh` pronto | Charles escolhe a máquina |
| Rollback de produção nunca ensaiado | ACEITE 30 (`acao=rollback`) | Charles autoriza |
| Validação jurídica de quórum, edital, ata, assinatura e LGPD | `docs/ESTADO-ATUAL.md` §5 e §17 (D63) | Charles + advogado |
| `certbot renew` da VPS falha por certificados vencidos de outros sites | `docs/ESTADO-ATUAL.md` §17 | Charles (VPS) |
| Cobrança do SaaS nunca testada no Asaas sandbox | `docs/ESTADO-ATUAL.md` §14 | Charles (chave sandbox) + Claude |

### 4.2 Produto e vendas
- **Sem tabela de preços pública.** `/precos` é um "Em breve" (`apps/web/src/soweb/rotas.tsx`, linhas 33 a 38). A landing não mostra preço (`docs/REVISAO-LANDING.md`).
- **Prazo do piloto indefinido:** `piloto_ate` nulo, sem cobrança até o superadmin definir (`docs/ESTADO-ATUAL.md` §13).
- **Mudar preço de assinatura é manual no Asaas** (D50) e o preço na virada do mês não foi conferido (§13).
- **Ninguém usou com um condomínio real.** Sem entrevistas registradas (plano de negócio §11).
- **Sem monitor externo de disponibilidade** (`docs/ESTADO-ATUAL.md` §17).

### 4.3 Funcionalidades incompletas
- Voto secreto desativado (ACEITE 18, D40).
- CondoConta sem contrato documentado (ACEITE 14a); nenhum banco homologado com conta real (ACEITE 14b); aviso real da Efí não visto (14c).
- `iaLerDocumento` em 501 (D54): a leitura de nota fiscal prometida no plano de negócio não existe.
- Pendências de contrato citadas em `docs/ESTADO-ATUAL.md` §13 ainda abertas: resposta reduzida de `condominioObter`, `assinaturaCancelar`, faturas no /super, `cotacaoReprovar`, várias unidades em `mUnidade`, `meuVoto` por unidade, código curto de visitante, chave de idempotência nos cadastros.
- Telas: IA na gestão e avaliação do prestador (§13).
- Regras: trocar a senha não remove o push dos outros aparelhos; parte das telas de `/m` filtra só na tela para gestores (§13).

### 4.4 Qualidade e operação
- Teste em aparelho real e leitor de tela nunca feitos (`docs/APP-MOBILE.md`; §13).
- No CI, o teste da cifra do backup pula por falta de `pg_dump 16` no runner (registro do piloto §10).
- VPS compartilhada sem swap, limites somando ~14 GB em 7,8 GB e disco a 79% (`docs/ESTADO-ATUAL.md` §17).
- Teste `rotas.test.tsx` "superadmin vê o painel /super" instável com máquina carregada (ACEITE 27).

## 5. Pesquisa de mercado

### 5.1 Público e problema
- **Tamanho do público:** 327 mil condomínios ativos e cerca de 39 milhões de moradores no Brasil (Censo Condominial 2026, [Estado de Minas, 08/2026](https://www.em.com.br/mundo-corporativo/2026/08/7474336-censo-2026-revela-dados-do-mercado-condominial-brasileiro.html)).
- **Custo crescente:** taxa condominial média de R$ 516 no 1º semestre de 2025, alta de 24,9% desde 2022 ([InfoMoney](https://www.infomoney.com.br/?p=3155414)).
- **Inadimplência:** 12,5% no 1º semestre de 2026, atrasos acima de 30 dias (Censo Condominial 2026/2027, [SBT News, 05/12/2026](https://sbtnews.sbt.com.br/noticia/brasil/inadimplencia-em-condominios-chega-a-12-5-no-brasil)).
- **Síndico profissional CLT:** média de R$ 1.520 por mês ([Estado de Minas, 04/2026](https://www.em.com.br/economia/economia-digital/2026/04/7405308-gestao-digital-de-condominios-avanca-e-movimenta-rs-800-milhoes.html)). Isso mostra que o síndico tem orçamento curto e pouco tempo.
- **Problema central:** a autogestão sobrecarrega o síndico, sobretudo acima de 30 unidades, e o deixa exposto a erros contábeis, trabalhistas e de prestação de contas ([Group Software, autogestão](https://www.groupsoftware.com.br/blog/autogestao-condominial/)). O Kondify ataca exatamente isso com rotinas guiadas, aprovação do conselho e prova documental.

### 5.2 Concorrentes
Preços vistos em 12 e 13/12/2026.

| Nome | País | O que faz | Preço público | Ponto forte | Ponto fraco | Fonte |
|---|---|---|---|---|---|---|
| uCondo | BR | Gestão para autogestão, administradoras, síndico profissional; IA Móra no WhatsApp | A partir de R$ 139/mês; tarifa só na liquidação do boleto | ~7.000 condomínios, R$ 800 mi transacionados em 2025, IA resolve 66% sem escalar | Preço depende de consulta; foco amplo | [blog uCondo](https://www.ucondo.com.br/blog/ucondo-e-confiavel-conheca-o-aplicativo-para-condominio-ucondo), [Estado de Minas](https://www.em.com.br/economia/economia-digital/2026/04/7405308-gestao-digital-de-condominios-avanca-e-movimenta-rs-800-milhoes.html) |
| V3RCondo | BR | Gestão para condomínios em autogestão | Grátis (básico); Pro R$ 129,90 (1 a 20 un.), R$ 279,90 (21 a 50), R$ 499,90 (51 a 100), R$ 899,90 (101 a 200); 30 dias grátis sem cartão; Asaas | Tabela clara, plano grátis, sem fidelidade | Assistente por Telegram com franquia; marca pouco conhecida | [v3rcondo.com.br](https://v3rcondo.com.br/) |
| CondomaisApp | BR | 28+ módulos, IA "Severino" | R$ 99,99 (até 10 un.) a R$ 699 (mais de 3.000 un.), 12 faixas; 30 dias grátis sem cartão; Asaas | Todos os módulos em todos os planos | App de loja "em breve"; mensagens divergentes no site | [condomais.app.br](https://condomais.app.br/) |
| BRCondominio | BR | ERP para administradoras e síndicos, BRPagamento | A partir de R$ 89, proporcional às unidades; usuários ilimitados | Cashback por boleto, 50+ relatórios, assembleia com assinatura | Números contraditórios no próprio site | [brcondominio.com.br](https://www.brcondominio.com.br/) |
| Superlógica Condomínios | BR | ERP de administradoras; app Gruvi | Não publicado (b2bstack mostra só "R$ 0" de entrada) | Líder entre administradoras | Distribui por administradoras; o app do morador depende delas (plano de negócio §2) | [b2bstack](https://www.b2bstack.com.br/compare/condominio-auto-gestao-vs-superlogica-condominios) |
| Condomínio Auto-Gestão | BR | Sistema para autogestão | Não publicado | Nome alinhado ao público | Sem avaliações no b2bstack | [b2bstack](https://www.b2bstack.com.br/compare/condominio-auto-gestao-vs-superlogica-condominios) |
| SíndicoNet PRO | BR | Conteúdo, IA e comunidade para síndicos (não é ERP) | R$ 49,90/mês | Audiência grande de síndicos | Não faz financeiro | [sindiconet.com.br/assine](https://sindiconet.com.br/assine) |
| Townsq, Winker | BR | Apps de comunicação e portaria | Não encontrado preço público | Marca forte no morador | Financeiro dependente de administradora | Pesquisa sem preço público (não achei) |

### 5.3 Tamanho e tendências
- 327 mil condomínios e 39 milhões de moradores (fonte acima). Se 5% migrassem para autogestão com software a R$ 400/mês, seriam ~R$ 78 milhões/ano em assinaturas (cálculo inferido, não é número de fonte).
- A gestão digital cresce: o uCondo ganhou 1.000 condomínios em 2025 e mira 9.000 até o fim de 2026 ([Estado de Minas](https://www.em.com.br/economia/economia-digital/2026/04/7405308-gestao-digital-de-condominios-avanca-e-movimenta-rs-800-milhoes.html)).
- **Tendências:** IA no atendimento ao morador por WhatsApp (uCondo Móra, CondomaisApp Severino), cobrança via Asaas com Pix e boleto como padrão de mercado, assembleia virtual com assinatura eletrônica já virou recurso esperado (BRCondominio).

### 5.4 O que faz o cliente pagar e o que reclama dos concorrentes
- **Paga por:** economia contra a administradora (de R$ 1.500 a R$ 5.000/mês, Group Software), transparência para o morador, segurança jurídica do síndico e não ter que trocar de banco.
- **Reclama de:** preço escondido ("sob consulta" em Superlógica, Townsq, uCondo acima do piso), app do morador que some quando o condomínio sai da administradora (Gruvi, plano de negócio §2), franquias de mensagens de IA (V3RCondo, CondomaisApp), sobrecarga do síndico na autogestão (Group Software). A página do Reclame Aqui do uCondo não abriu nesta pesquisa (não verificado).

### 5.5 Diferencial possível
1. **"Seu dinheiro nunca passa por nós" + conector com o banco atual.** Nenhum concorrente pesquisado destaca a combinação de não custodiar dinheiro e aceitar Sicredi, PJBank, Cora, Efí e CNAB do banco que já existe.
2. **Prova e governança:** lançamento imutável, aprovação do conselho com número mínimo de pessoas, ata assinada com verificação pública. Isso vira argumento jurídico para o síndico ("você tem prova de tudo").
3. **Kit de saída da administradora** (`gestao/transicao`, importação da planilha, painel de economia): ninguém pesquisado vende a transição como produto.
4. **Transparência em tempo real para o morador** sem expor quem deve (ACEITE 23).
5. Fraqueza a corrigir: concorrentes publicam preço e têm teste grátis de 30 dias; o Kondify ainda não.

## 6. Proposta de produto

**Posicionamento em uma frase.** "O Kondify faz o trabalho da administradora por uma fração do custo, com o dinheiro na conta do condomínio e prova de tudo para o síndico e o conselho."

**Cliente ideal (ICP).** Condomínio residencial de 40 a 250 unidades que paga administradora (R$ 1.500 a R$ 5.000/mês) e tem um conselho organizado; decisor é o síndico morador com apoio do conselho fiscal; já tem CNPJ e conta em Sicredi, PJBank, Cora, Efí ou banco com CNAB.

**Proposta de valor.**
- Economia mensal mostrada no painel de economia desde o primeiro mês.
- Morador com app bom (PWA e lojas) que não some com a troca de administradora.
- Síndico protegido: rotinas guiadas, aprovação do conselho, trilha de auditoria, ata assinada.

**Planos e preços sugeridos** (hipótese para o Charles validar; usa o modelo já pronto de base + por unidade, `PRECO_BASE_CENTAVOS` e `PRECO_POR_UNIDADE_CENTAVOS`):

| Plano | Preço mensal sugerido | Exemplo | Lógica |
|---|---|---|---|
| Kondify | R$ 149 base + R$ 3,00 por unidade ativa, mínimo R$ 199 | 50 un. = R$ 299; 100 un. = R$ 449; 200 un. = R$ 749 | Abaixo do V3RCondo na faixa de 101 a 200 (R$ 899,90) e acima dos pisos baratos; o mínimo cobre o custo de suporte |
| Anual | 10 meses pelo preço de 12 (2 meses grátis) | 100 un. = R$ 4.490/ano | Reduz cancelamento; padrão do mercado |
| Migração assistida (opcional) | R$ 990 por condomínio, grátis no piloto | Importação, conexão do banco e treinamento | Remove o maior medo (a troca) e paga o tempo da equipe |
| Síndico profissional | 15% de desconto a partir do 3º condomínio | 3 condomínios de 100 un. = R$ 1.145/mês | Um cliente traz vários condomínios (plano de negócio §3) |

Regras: teste grátis de 30 dias sem cartão (mercado oferece 30 dias: V3RCondo, CondomaisApp); sem fidelidade; IA sem franquia visível no plano básico até haver custo medido (usar limite técnico interno).

**Canais de venda e aquisição.**
1. Indicação da administradora de referência e piloto com 3 a 5 condomínios (plano de negócio §7).
2. Contadores parceiros: o contador que atende vários condomínios recebe exportação organizada (`financeiroExportacao.ts`) e comissão recorrente de 10% (sugestão).
3. Conteúdo: guia "como sair da administradora" e calculadora de economia (a calculadora já existe na landing, `apps/web/src/soweb/Landing.tsx`).
4. SEO local: páginas "autogestão de condomínio em <cidade>" para as cidades do piloto.
5. Comunidades de síndicos (SíndicoNet, grupos de Facebook e WhatsApp de síndicos).

**Funil.** Landing com calculadora → "Teste 30 dias grátis" → `/cadastro` → `/novo-condominio` com o condomínio demo lado a lado → importação da planilha → primeira cobrança gerada com o banco simulado → convite ao conselho → assinatura no dia 30. Alternativa para condomínio grande: "Agendar demonstração" com o Vila Serena (DEMO).

## 7. Inventário completo de melhorias

Prioridade: P0 bloqueia venda ou dado real; P1 necessário para o produto vendável; P2 lançamento e crescimento; P3 depois. Esforço: P (até 1 dia), M (2 a 5 dias), G (mais de 1 semana).

| ID | Área | Melhoria | Por que importa | Prior. | Esf. | Critério de pronto |
|---|---|---|---|---|---|---|
| K-01 | infraestrutura | Preencher `BACKUP_CHAVE_PUBLICA` na VPS e conferir backup `.age` | Sem isso o backup fica em claro (ACEITE 30) | P0 | P | /super → Saúde verde no item backup; arquivo não abre sem a chave privada |
| K-02 | infraestrutura | Agendar `infra/backup/copia-externa.sh` fora da VPS | Perder a VPS hoje perde tudo | P0 | P | Cópia restaurada com `teste-restore.sh` fora da VPS |
| K-03 | infraestrutura | Ensaiar `acao=rollback` no Actions | Rollback nunca rodou | P0 | P | Volta ao commit anterior com saúde verde e retorno registrado em `docs/VPS.md` |
| K-04 | segurança | Isolar a renovação do certificado do Kondify das falhas de outros sites | `certbot renew` global falha | P0 | P | Renovação a seco do Kondify passa; alerta do workflow "Certificado HTTPS" testado |
| K-05 | vendas/cobrança | Testar a assinatura no Asaas sandbox ponta a ponta (criar, pagar Pix, atrasar, suspender, reativar) | Receita nunca testada | P0 | M | Teste automatizado com sandbox mais roteiro manual registrado; estados piloto → ativa → inadimplente → suspensa conferidos |
| K-06 | LGPD | Parecer jurídico sobre assembleia virtual, quórum, ata, assinatura e política de privacidade | Risco de anular assembleia | P0 | M | Parecer arquivado e ajustes com teste |
| K-07 | vendas/cobrança | Publicar `/precos` com a tabela da seção 6, lida das variáveis de preço | Hoje "Em breve" | P1 | P | Página mostra preço calculado por nº de unidades e é igual ao que o Asaas cobra |
| K-08 | vendas/cobrança | Simulador de preço na landing (unidades → mensalidade) ligado à calculadora de economia | Mostra economia líquida | P1 | P | Mesmo número da `/precos`; teste unitário |
| K-09 | onboarding | Teste grátis de 30 dias sem cartão: definir `piloto_ate` automático no cadastro | `piloto_ate` nulo hoje | P1 | P | Condomínio novo nasce com 30 dias e recebe e-mails D-7, D-3, D-0 |
| K-10 | vendas/cobrança | Preço na virada do mês: recalcular unidades ativas e atualizar a assinatura no Asaas | Hoje manual (D50) | P1 | M | Job mensal atualiza valor; teste com sandbox |
| K-11 | vendas/cobrança | `assinaturaCancelar` e faturas visíveis no /super e em `/assinatura` | Pendência de contrato §13 | P1 | M | Síndico cancela e vê faturas; teste de API |
| K-12 | onboarding | Assistente de primeiros passos no `/gestao` (checklist: unidades, banco, primeira cobrança, convidar conselho, convidar moradores) | Ativação | P1 | M | Checklist persiste progresso; evento de ativação registrado |
| K-13 | onboarding | Importação guiada com modelo pré-preenchido e vídeo curto | Migração é a maior barreira | P1 | M | Modelo baixável por tipo; erro por linha com sugestão de correção |
| K-14 | onboarding | Condomínio de demonstração lado a lado para quem está no teste | Ver antes de configurar | P2 | M | Botão "ver exemplo" abre o Vila Serena em leitura |
| K-15 | produto | Leitura de nota fiscal por IA (`iaLerDocumento`) com revisão humana | Prometido; hoje 501 | P2 | M | Foto ou PDF → rascunho de despesa com fornecedor, valor e data; síndico confirma |
| K-16 | produto | IA na gestão: rascunho de comunicado, resumo do mês, rascunho de ata | Pendência §13 | P2 | M | Três ações com rascunho editável; nunca grava sem confirmação |
| K-17 | produto | Assistente do morador com citações reais (`citacoes` hoje vazia) | Confiança na resposta | P2 | P | Resposta mostra trecho e documento de origem |
| K-18 | produto | Voto secreto com desenho que não liga voto a unidade (D40) ou remover do produto | ACEITE 18 | P2 | G | ADR aprovado e teste que procura a ligação no banco; ou item retirado do PRD e da UI |
| K-19 | produto | Homologar Sicredi e Efí com conta real de um condomínio piloto | ACEITE 14b, 14c | P1 | M | Boleto real registrado, pago e baixado; fixture real no teste |
| K-20 | produto | CondoConta: obter contrato e implementar, ou retirar da lista pública de bancos | ACEITE 14a | P2 | M | Adaptador testado ou nome removido da landing e do PRD |
| K-21 | produto | Inter e Sicoob por API (bancos citados no plano de negócio) | Mais condomínios conectáveis | P3 | G | Adaptador com os 5 testes padrão |
| K-22 | produto | Open Finance para extratos (roadmap 1.x) | Conciliação sem OFX manual | P3 | G | Extrato importado automaticamente de um banco |
| K-23 | produto | Várias unidades em `mUnidade` e `meuVoto` por unidade | Proprietário com 2 unidades | P1 | M | Morador alterna unidades; voto por unidade |
| K-24 | produto | Código curto de visitante | Portaria sem QR | P2 | P | Código de 6 dígitos validado na portaria |
| K-25 | produto | `cotacaoReprovar` e avaliação do prestador | Pendência §13 | P2 | P | Fluxo completo com nota de 1 a 5 |
| K-26 | produto | Marketplace aberto de prestadores (fase 1.x) | Receita extra | P3 | G | Prestador se cadastra sem convite; verificação manual |
| K-27 | produto | Módulo de funcionários do condomínio (ponto, férias, envio ao contador) | Dor trabalhista do síndico | P3 | G | Cadastro e exportação ao contador |
| K-28 | produto | Notificações por WhatsApp (oficial, Cloud API) para cobrança e encomenda | Morador lê WhatsApp, não e-mail | P2 | M | Template aprovado na Meta; opt-in registrado |
| K-29 | produto | Push nativo remoto no app (FCM e APNs) | Hoje Web Push | P2 | M | Push chega com app fechado em Android e iPhone |
| K-30 | UX | Revisão das telas do morador em celular real e leitor de tela | Nunca testado (§13) | P1 | M | Roteiro de acessibilidade com TalkBack e VoiceOver sem bloqueio |
| K-31 | UX | Tela de preferências de aviso para quem é só da gestão | Pendência §14 | P2 | P | Gestor escolhe canais por categoria |
| K-32 | UX | Filtro no servidor para gestores nas telas de `/m` | Hoje filtra na tela (§13) | P1 | P | Teste que confere a resposta da API, não a tela |
| K-33 | UX | Busca global no `/gestao` (unidade, morador, cobrança) | Síndico acha rápido | P2 | M | Busca responde em < 300 ms com 500 unidades |
| K-34 | UX | Modo "fechar o mês em 5 passos" guiado | Tempo de fechamento é métrica | P2 | M | Passo a passo com pendências em vermelho |
| K-35 | segurança | Trocar a senha remove o push dos outros aparelhos | Pendência §13 | P1 | P | Teste: inscrição de push apagada após troca |
| K-36 | segurança | Chave de idempotência nos cadastros | Pendência §13 | P2 | P | Dois envios iguais criam um registro |
| K-37 | segurança | Revisão de segurança antes do primeiro cliente real com `/security-review` no diff acumulado | Regra do repo | P1 | P | Sem ALTO ou CRÍTICO abertos |
| K-38 | segurança | DMARC de `p=none` para `quarantine` depois de 14 dias de relatório | Antifraude de e-mail | P2 | P | Registro DNS atualizado e e-mails entregues |
| K-39 | LGPD | Termo de uso e contrato de tratamento de dados (condomínio controlador, Kondify operador) | Exigência de LGPD em B2B | P0 | M | DPA anexo ao cadastro com aceite registrado |
| K-40 | LGPD | Página de encarregado (DPO) e canal de titular | LGPD art. 41 | P1 | P | E-mail do encarregado publicado e testado |
| K-41 | LGPD | Política de retenção após cancelamento (exportação completa, prazo de exclusão) | PRD §15 promete exportação | P1 | M | Exportação ZIP testada; exclusão agendada com aviso |
| K-42 | infraestrutura | Monitor externo de disponibilidade com alerta | Pendente (§17) | P1 | P | Alerta chega ao Charles em até 5 min de queda |
| K-43 | infraestrutura | Rodar o teste da cifra do backup no CI com `pg_dump 16` | Hoje pula no runner | P2 | P | Job de CI usa container Postgres 16 com cliente |
| K-44 | infraestrutura | Plano de capacidade da VPS (swap, limites, disco) ou VPS dedicada ao primeiro cliente | VPS sem swap e disco a 79% | P1 | M | Swap configurado, alerta de disco a 85%, limites revisados |
| K-45 | infraestrutura | Ambiente de homologação separado (subdomínio) | Bancos e Asaas em sandbox sem tocar produção | P2 | M | `homolog.kondify.com.br` com dados fictícios |
| K-46 | qualidade | Estabilizar `rotas.test.tsx` (superadmin) | Teste instável | P2 | P | 20 execuções seguidas verdes |
| K-47 | qualidade | E2E dos fluxos de cadastro → teste → assinatura | Receita sem E2E | P1 | M | Spec Playwright com Asaas simulado |
| K-48 | qualidade | E2E de reserva, encomenda e visitante | Fluxos do morador sem E2E | P2 | M | 3 specs novas verdes |
| K-49 | qualidade | Teste em aparelho real Android e iPhone (roteiro de `docs/APP-MOBILE.md`) | Nunca feito | P1 | M | Relatório com fotos e versão do SO |
| K-50 | mobile | Publicar nas lojas (contas, ficha, capturas, conta de revisão) | App só por PWA hoje | P1 | M | App aprovado na Play Store e App Store |
| K-51 | mobile | Assinar AAB e iOS com as secrets das lojas | Hoje sai sem assinatura | P1 | P | Workflow gera AAB assinado e envia ao TestFlight |
| K-52 | marketing/SEO | Página de preços indexável, FAQ com schema e meta tags | Busca por "sistema de autogestão de condomínio" | P1 | P | Lighthouse SEO ≥ 95; sitemap com `/precos` |
| K-53 | marketing/SEO | Guia gratuito "como sair da administradora" (PDF e página) | Isca de lead | P1 | M | Download com e-mail opcional e consentimento |
| K-54 | marketing/SEO | Páginas de comparação honestas (Kondify x administradora; x planilha) | Decisão do conselho | P2 | M | Duas páginas publicadas com fontes |
| K-55 | marketing/SEO | Formulário de demonstração com agenda | Condomínio grande quer conversa | P1 | P | Pedido chega ao /super e ao e-mail |
| K-56 | marketing/SEO | Casos de piloto com economia real | Prova social | P2 | P | 2 casos publicados com autorização |
| K-57 | vendas/cobrança | Programa de indicação (síndico indica síndico: 1 mês grátis para os dois) | Plano de negócio §7 | P2 | M | Código de indicação aplicado no Asaas |
| K-58 | vendas/cobrança | Programa de contador parceiro com comissão recorrente | Canal com vários condomínios | P2 | M | Painel do parceiro com condomínios e comissão |
| K-59 | vendas/cobrança | Painel do síndico profissional (vários condomínios num só login, visão consolidada) | Fase 3 do público | P2 | G | Visão com inadimplência e caixa de todos os condomínios |
| K-60 | suporte | Central de ajuda com artigos por tela e link contextual "?" | Reduz suporte | P1 | M | 30 artigos; link em cada tela de gestão |
| K-61 | suporte | Chat ou WhatsApp de suporte com horário | Síndico idoso prefere conversa | P1 | P | Canal publicado; SLA de resposta definido |
| K-62 | suporte | Acesso de suporte com prazo concedido pelo síndico (já existe) documentado para o cliente | Confiança | P2 | P | Artigo e tela explicam o acesso |
| K-63 | produto | Relatório anual para assembleia ordinária (prestação do ano, orçamento do próximo) | Momento de renovação | P2 | M | PDF anual gerado com um clique |
| K-64 | produto | Previsão orçamentária com sugestão de taxa ordinária (já no PRD) validada com contador | Valor percebido | P2 | P | Contador parceiro confere 3 casos |
| K-65 | produto | Garantidora: conciliação dos repasses (Duplique e similares) testada com dado real | Muitos condomínios usam | P3 | M | Repasse importado e conciliado |
| K-66 | produto | Integração de portaria (facial, interfone) | Roadmap 2.x | P3 | G | Um parceiro integrado |
| K-67 | infraestrutura | Observabilidade: erros por rota no /super com alerta | Hoje só painel | P2 | M | Alerta quando erro 5xx passar de 1% |
| K-68 | qualidade | Decidir sobre as 5 branches do Dependabot de actions | Higiene do repo | P3 | P | Branches mescladas ou fechadas |
| K-69 | produto | Exportação completa do condomínio (dados + arquivos) pelo síndico | Confiança para entrar | P1 | M | ZIP com CSV e anexos, testado |
| K-70 | marketing/SEO | Registro da marca no INPI e nomes nas lojas | Proteção | P1 | P | Protocolo do INPI registrado |

## 8. Roteiro em fases

### Fase 0: arrumar a casa (1 a 2 semanas)
- **Objetivo:** poder guardar dado real com segurança e cobrar com segurança.
- **Itens:** K-01, K-02, K-03, K-04, K-05, K-06, K-37, K-39, K-42, K-44.
- **Critério de saída:** backup cifrado com cópia externa restaurada; rollback ensaiado; Asaas sandbox verde; parecer jurídico recebido; monitor externo ativo.

### Fase 1: produto vendável mínimo (2 a 4 semanas)
- **Objetivo:** um síndico consegue entrar sozinho, testar 30 dias e assinar.
- **Itens:** K-07, K-08, K-09, K-10, K-11, K-12, K-13, K-19, K-23, K-30, K-32, K-35, K-40, K-41, K-47, K-49, K-52, K-53, K-55, K-60, K-61, K-69, K-70.
- **Critério de saída:** preço público igual ao cobrado; fluxo cadastro → teste → assinatura com E2E; um banco real homologado; central de ajuda no ar.

### Fase 2: lançamento (4 a 8 semanas)
- **Objetivo:** piloto com 3 a 5 condomínios pagantes e apps nas lojas.
- **Itens:** K-14, K-15, K-16, K-17, K-24, K-25, K-28, K-29, K-31, K-33, K-34, K-36, K-38, K-43, K-45, K-46, K-48, K-50, K-51, K-54, K-56, K-57, K-62, K-63, K-64, K-67.
- **Critério de saída:** 3 condomínios pagando; app aprovado nas duas lojas; 2 casos de economia publicados; NPS do síndico ≥ 40.

### Fase 3: crescimento (trimestre seguinte)
- **Objetivo:** canais que trazem vários condomínios por vez.
- **Itens:** K-18, K-20, K-21, K-22, K-26, K-27, K-58, K-59, K-65, K-66, K-68.
- **Critério de saída:** 30 condomínios ativos; pelo menos 1 contador parceiro e 1 síndico profissional com 3 ou mais condomínios.

## 9. Plano de execução para o Claude Code

Regras do repositório que valem para toda tarefa (de `CLAUDE.md` e `AGENTS.md`): português do Brasil na interface; dinheiro em centavos; contratos só em `packages/shared/src/api/*` e toda rota nova no `ROTAS` com guarda; migração nova com `pnpm db:generate` e `SELECT kondify_aplicar_rls();` se tiver `condominio_id`; `pnpm lint`, `pnpm typecheck`, `pnpm test` e `/security-review` antes de concluir; deploy só pelo GitHub Actions. Regra do Charles registrada no piloto: commit direto na `main` só com autorização dele na conversa.

### Tarefa 1: página de preços real
- **Objetivo:** trocar o "Em breve" de `/precos` por uma tabela calculada pelas mesmas variáveis que o Asaas usa.
- **Fecha:** K-07, K-08, K-52.
- **Arquivos prováveis:** `apps/web/src/soweb/rotas.tsx`, nova `apps/web/src/soweb/Precos.tsx`, `packages/shared/src/api/rotas.ts` (rota pública de preço), `apps/api/src/rotas/saas.ts`, `apps/web/src/soweb/Landing.tsx`.
- **Passos:** criar rota pública `GET /api/saas/precos` que devolve base, valor por unidade, mínimo e dias de teste a partir do `config`; tela com simulador de unidades; FAQ; link na landing; meta tags.
- **Critério de aceite:** o valor mostrado para N unidades é igual ao calculado pelo serviço do Asaas; a rota não existe no build `app` (verificador de bundle continua verde).
- **Como testar:** teste de API do cálculo; teste de tela com 50, 100 e 200 unidades; `pnpm --filter @kondify/web build:app`.
- **Prompt para o Claude Code:**
```
Leia CLAUDE.md, AGENTS.md, docs/PRD.md §15 e apps/web/src/soweb/rotas.tsx. Substitua a rota /precos (hoje EmBreve) por uma página de preços real.
1) Crie em packages/shared/src/api um contrato público saasPrecos (sem guarda de login, com rate limit) que devolve { baseCentavos, porUnidadeCentavos, minimoCentavos, diasTeste }.
2) Implemente em apps/api lendo PRECO_BASE_CENTAVOS e PRECO_POR_UNIDADE_CENTAVOS do config; adicione PRECO_MINIMO_CENTAVOS e DIAS_TESTE ao config e ao deploy/env.modelo, sem valores reais.
3) Crie apps/web/src/soweb/Precos.tsx com simulador (número de unidades -> mensalidade e valor anual com 2 meses grátis), FAQ e botão "Testar 30 dias grátis" para /cadastro.
4) Use a mesma função de cálculo do worker de assinatura (extraia para packages/shared se preciso) para não divergir.
5) Testes: unidade do cálculo, API e tela. Rode pnpm lint, pnpm typecheck, pnpm test e pnpm --filter @kondify/web build:app. Rode /security-review no diff.
Não invente preço: os valores vêm só do ambiente. Registre a decisão em docs/DECISOES.md.
```

### Tarefa 2: teste grátis automático de 30 dias
- **Objetivo:** todo condomínio novo nasce em piloto com prazo e régua de e-mails.
- **Fecha:** K-09.
- **Arquivos prováveis:** `apps/api/src/servicos/cadastro.ts`, `apps/api/src/servicos/saas.ts`, `apps/worker/src/saas.ts`, modelos de e-mail em `apps/worker/src/plataformaEmail.ts`.
- **Passos:** definir `piloto_ate = hoje + DIAS_TESTE` na criação; job diário que manda e-mail em D-7, D-3 e D-0; banner no `/gestao` com dias restantes; ao fim, estado conforme PRD §15.
- **Critério de aceite:** condomínio criado hoje tem `piloto_ate` correto no fuso de São Paulo; e-mails saem uma vez cada.
- **Como testar:** testes do worker com relógio controlado; E2E com `POST /e2e/relogio`.
- **Prompt para o Claude Code:**
```
Leia docs/PRD.md §15 e docs/ESTADO-ATUAL.md §13 (piloto_ate nulo). Implemente o teste grátis automático:
- Na criação de condomínio, preencha piloto_ate = hoje + DIAS_TESTE (config) usando as funções de data de packages/shared/src/datas.ts (fuso America/Sao_Paulo).
- Job diário no worker manda e-mails de aviso em D-7, D-3 e D-0 (idempotente: uma vez por condomínio e marco), com modelos no padrão visual dos e-mails existentes.
- Banner no /gestao com dias restantes e link para /assinatura (só no build web).
- O superadmin continua podendo alterar piloto_ate no /super.
Testes do worker com relógio controlado e teste de API. Rode lint, typecheck, test e /security-review.
```

### Tarefa 3: Asaas em sandbox ponta a ponta
- **Objetivo:** provar a receita antes do primeiro cliente.
- **Fecha:** K-05, K-10, K-11, K-47.
- **Arquivos prováveis:** `apps/worker/src/saasAsaas.ts`, `apps/api/src/rotas/saas.ts`, `apps/web/src/soweb/Assinatura.tsx`, `apps/web/src/soweb/super/Assinaturas.tsx`, `e2e/testes/`.
- **Passos:** conferir na documentação oficial do Asaas os endpoints de assinatura e o webhook (registrar a versão em `DECISOES.md`); implementar `assinaturaCancelar`; listar faturas no `/assinatura` e no /super; job de recálculo de unidades ativas na virada do mês com `PUT /subscriptions/{id}`; E2E com Asaas simulado.
- **Critério de aceite:** roteiro manual no sandbox registrado em `docs/TESTES.md` (criar, pagar Pix, vencer, inadimplente após 15 dias, suspensa após 45, reativar).
- **Como testar:** testes com respostas gravadas; E2E; roteiro no sandbox com a chave que o Charles fornecer no `.env` local.
- **Prompt para o Claude Code:**
```
Leia docs/PRD.md §15, docs/DECISOES.md (D48, D50) e apps/worker/src/saasAsaas.ts. Antes de codar, confira em docs.asaas.com os endpoints atuais de subscriptions e webhooks e registre a versão em docs/DECISOES.md.
Implemente: (1) assinaturaCancelar no contrato e na API, com reautenticação; (2) faturas da assinatura em /assinatura e no /super; (3) job mensal que recalcula unidades ativas e atualiza o valor da assinatura no Asaas, idempotente; (4) E2E Playwright do fluxo cadastro -> teste -> assinatura com o Asaas simulado.
Nunca grave a chave do Asaas no repositório. Rode lint, typecheck, test, pnpm e2e e /security-review.
```

### Tarefa 4: checklist de primeiros passos
- **Objetivo:** levar o síndico do cadastro à primeira cobrança sem ajuda.
- **Fecha:** K-12, K-13.
- **Arquivos prováveis:** `apps/web/src/gestao/painel`, `apps/web/src/gestao/importacao`, `apps/api/src/servicos/condominio.ts`.
- **Passos:** calcular no servidor o progresso (unidades, banco, primeira cobrança, conselho convidado, moradores convidados); cartão no painel; modelos de planilha pré-preenchidos por tipo; mensagens de erro com sugestão.
- **Critério de aceite:** checklist some quando completo; evento de ativação gravado na auditoria da plataforma.
- **Como testar:** teste de API do progresso; teste de tela.
- **Prompt para o Claude Code:**
```
Crie um checklist de primeiros passos no painel /gestao. O progresso é calculado no servidor (rota nova no ROTAS com guarda de gestão): unidades cadastradas, conexão bancária ativa (inclusive simulado), primeira cobrança gerada, conselho convidado, moradores convidados. Mostre um cartão com o próximo passo e link direto. Grave um evento de ativação na auditoria da plataforma quando os 5 passos fecharem.
Melhore a importação: modelo de planilha com exemplo preenchido por tipo e mensagens de erro por linha com sugestão de correção (apps/api/src/servicos/condominioImportacao.ts).
Testes de API e de tela. Rode lint, typecheck, test e /security-review.
```

### Tarefa 5: correções de segurança pendentes
- **Objetivo:** fechar as pendências pequenas de segurança e de filtro.
- **Fecha:** K-32, K-35, K-36.
- **Arquivos prováveis:** `apps/api/src/servicos/senhas.ts`, `apps/api/src/rotas/push.ts`, `apps/api/src/rotas/morador.ts`, `apps/api/src/servicos/cadastro.ts`.
- **Passos:** apagar inscrições de push dos outros aparelhos ao trocar senha; filtrar no servidor o que gestores veem em `/m`; aceitar `Idempotency-Key` nos cadastros.
- **Critério de aceite:** testes novos falham sem a correção e passam com ela.
- **Como testar:** `pnpm --filter @kondify/api test`.
- **Prompt para o Claude Code:**
```
Leia docs/ESTADO-ATUAL.md §13 (Regras e Contrato). Corrija três pendências, cada uma com teste que falha antes da correção:
1) Trocar a senha remove as inscrições de push de todos os outros aparelhos do usuário.
2) Nas rotas /m usadas por quem também é da gestão, o filtro por unidade acontece no servidor (hoje parte filtra só na tela).
3) Cadastro de condomínio e de conta aceitam Idempotency-Key: dois envios iguais criam um único registro.
Rode lint, typecheck, test e /security-review.
```

### Tarefa 6: múltiplas unidades do morador
- **Objetivo:** proprietário com duas unidades usa uma conta só.
- **Fecha:** K-23.
- **Arquivos prováveis:** `packages/shared/src/api/rotas.ts` (`mUnidade`), `apps/api/src/rotas/morador.ts`, `apps/web/src/m/*`, `apps/api/src/servicos/assembleiasApuracao.ts`.
- **Passos:** seletor de unidade no `/m`; `meuVoto` por unidade; cobranças por unidade escolhida.
- **Critério de aceite:** voto de uma unidade não conta para a outra; teste de isolamento continua verde.
- **Como testar:** testes de API e de quórum.
- **Prompt para o Claude Code:**
```
Hoje mUnidade assume uma unidade por morador. Altere o contrato (só o líder altera packages/shared/src/api, aqui você é o líder) para listar as unidades do usuário e aceitar a unidade escolhida nas rotas /m. Ajuste meuVoto para ser por unidade e a apuração de quórum para contar cada unidade separadamente. Adicione o seletor de unidade nas telas do morador.
Garanta que isolamento.test.ts e o E2E 40-morador-sem-divida-alheia continuem verdes. Rode lint, typecheck, test, e2e e /security-review.
```

### Tarefa 7: LGPD comercial
- **Objetivo:** contrato de tratamento de dados e canal do titular.
- **Fecha:** K-39, K-40, K-41, K-69.
- **Arquivos prováveis:** `apps/web/src/telas/publicas/index.tsx`, `apps/web/src/soweb/NovoCondominio.tsx`, `apps/api/src/servicos/condominio.ts`.
- **Passos:** página do encarregado; aceite do DPA no cadastro com versão e data; exportação completa do condomínio em ZIP; política de exclusão após cancelamento com aviso.
- **Critério de aceite:** aceite registrado com versão; ZIP contém todas as tabelas do condomínio e os arquivos.
- **Como testar:** teste de API da exportação comparando contagens.
- **Prompt para o Claude Code:**
```
Implemente o pacote LGPD comercial: (1) página pública do encarregado com e-mail vindo de VITE_ENCARREGADO_EMAIL; (2) aceite do termo de tratamento de dados no /novo-condominio, gravando versão e data; (3) exportação completa do condomínio (CSV por tabela + arquivos) em ZIP, só para o síndico, com reautenticação e auditoria; (4) política de retenção após cancelamento documentada e um job que avisa antes de excluir.
Os textos jurídicos ficam como rascunho marcado "aguardando revisão jurídica". Testes de API. Rode lint, typecheck, test e /security-review.
```

### Tarefa 8: monitor externo e capacidade
- **Objetivo:** saber da queda antes do cliente.
- **Fecha:** K-42, K-43, K-44.
- **Arquivos prováveis:** `.github/workflows/`, `docs/VPS.md`, `infra/`.
- **Passos:** workflow agendado que chama `/api/saude` a cada 5 min e abre alerta; job de CI com Postgres 16 e cliente 16 para o teste da cifra; documento de capacidade com swap e alerta de disco.
- **Critério de aceite:** queda simulada gera alerta; teste da cifra roda no CI.
- **Como testar:** executar o workflow manual; checar o log do CI.
- **Prompt para o Claude Code:**
```
Crie um workflow agendado (a cada 5 min) que chama https://www.kondify.com.br/api/saude e, em falha duas vezes seguidas, abre uma issue e envia e-mail pelo meio já usado nos alertas do repo. Ajuste o job de CI do teste backup-cifra para usar um container postgres:16 com o cliente 16, para não pular. Atualize docs/VPS.md com um plano de capacidade (swap, alerta de disco em 85%, limites por container). Não rode nada na VPS: só documente os comandos para o Charles.
```

### Tarefa 9: homologar Sicredi e Efí com conta real
- **Objetivo:** provar o conector com dinheiro real (o dinheiro não passa pelo Kondify).
- **Fecha:** K-19.
- **Arquivos prováveis:** `packages/bancos/src/adaptadores/sicredi.ts`, `efi.ts`, `packages/bancos/fixtures/`.
- **Passos:** com o piloto, registrar um boleto real de R$ 1,00, pagar, receber o aviso, baixar; gravar as respostas reais (sem dados pessoais) como fixtures.
- **Critério de aceite:** ACEITE 14 b e c marcados como atendidos.
- **Como testar:** roteiro manual em homologação e testes com as fixtures novas.
- **Prompt para o Claude Code:**
```
Prepare a homologação real de Sicredi e Efí: escreva em docs/TESTES.md o roteiro (registrar boleto de valor mínimo, pagar, receber aviso, baixar, cancelar), crie um comando de CLI que executa cada passo contra a conexão de um condomínio de homologação e grava as respostas anonimizadas como novas fixtures em packages/bancos/fixtures. Confira a documentação oficial atual de cada banco antes e registre a versão em docs/DECISOES.md. Não execute contra produção.
```

### Tarefa 10: leitura de nota fiscal por IA
- **Objetivo:** cumprir a promessa de IA operacional.
- **Fecha:** K-15, K-17.
- **Arquivos prováveis:** `apps/api/src/servicos/ia.ts`, `apps/api/src/rotas/ia.ts`, `apps/web/src/gestao/financeiro`.
- **Passos:** `iaLerDocumento` com o modelo de visão (`FUSAI_MODELO_VISAO`), saída validada por Zod, rascunho de despesa que o síndico confirma; citações no assistente do morador.
- **Critério de aceite:** nada é lançado sem confirmação; saída inválida vira erro amigável.
- **Como testar:** testes com respostas simuladas da IA.
- **Prompt para o Claude Code:**
```
Implemente iaLerDocumento (hoje 501, D54): recebe PDF ou imagem de nota fiscal já enviada como arquivo do condomínio, chama o modelo de visão da FusAI (FUSAI_MODELO_VISAO), valida a saída com Zod (fornecedor, CNPJ, valor em centavos, data, descrição) e devolve um rascunho de despesa. O síndico revisa e confirma; nada é gravado sem confirmação. Preencha citacoes no assistente do morador com o trecho e o documento de origem.
A IA fica opcional por condomínio (configuração existente). Testes com respostas simuladas. Rode lint, typecheck, test e /security-review.
```

### Tarefa 11: lojas de aplicativo
- **Objetivo:** app publicado nas duas lojas.
- **Fecha:** K-49, K-50, K-51.
- **Arquivos prováveis:** `.github/workflows/app-android.yml`, `app-ios.yml`, `apps/mobile`, `docs/APP-MOBILE.md`.
- **Passos:** preparar ficha, capturas e conta de revisão; ligar assinatura quando as secrets existirem; roteiro de teste em aparelho.
- **Critério de aceite:** AAB assinado gerado; build no TestFlight.
- **Como testar:** executar os workflows com as secrets do Charles.
- **Prompt para o Claude Code:**
```
Leia docs/APP-MOBILE.md e os workflows app-android.yml e app-ios.yml. Prepare a publicação: textos da ficha das lojas em pt-BR, lista de capturas necessárias, conta de revisão com dados fictícios (sem rodar seed em produção) e passos para ligar ANDROID_* e APPSTORE_* quando o Charles criar as secrets. Garanta que o build app continua sem rotas de venda. Não envie nada às lojas.
```

### Tarefa 12: suporte e central de ajuda
- **Objetivo:** reduzir dúvidas do síndico.
- **Fecha:** K-60, K-61, K-62.
- **Arquivos prováveis:** nova pasta `apps/web/src/ajuda`, `apps/web/src/gestao/*`.
- **Passos:** artigos em Markdown no próprio bundle; botão "?" por tela; canal de suporte configurável.
- **Critério de aceite:** 30 artigos; cada tela de gestão com link.
- **Como testar:** teste de tela que confere o link por rota.
- **Prompt para o Claude Code:**
```
Crie uma central de ajuda no próprio app (artigos em Markdown dentro do bundle, sem CDN): 30 artigos curtos cobrindo cadastro, importação, banco, cobrança, fechamento, prestação de contas, assembleia, portaria e morador. Adicione um botão "?" em cada tela de /gestao que abre o artigo daquela tela. Canal de suporte (e-mail e WhatsApp) lido de variáveis VITE_SUPORTE_*. Teste que toda rota de /gestao tem artigo.
```

## 10. Métricas de sucesso
| Métrica | Meta na Fase 2 | Como medir |
|---|---|---|
| Condomínios pagantes | 3 a 5 (piloto) e 30 na Fase 3 | /super → Assinaturas |
| Ativação (5 passos do checklist em 14 dias) | ≥ 60% dos testes | Evento de ativação |
| Conversão de teste em assinatura | ≥ 25% | Teste iniciado x primeira fatura paga |
| Economia por condomínio | ≥ 50% do custo da administradora | Painel de economia |
| Moradores ativos por semana | ≥ 40% | Logins semanais por condomínio |
| Tempo de fechamento do mês | ≤ 30 min | Do primeiro acesso ao fechamento |
| Cancelamento mensal | ≤ 2% | Asaas |
| Disponibilidade | ≥ 99,5% | Monitor externo |

## 11. Riscos, dependências e decisões do Charles
**Só o Charles pode fazer:**
1. Gerar a chave age e preencher `BACKUP_CHAVE_PUBLICA`; escolher a máquina da cópia externa.
2. Autorizar o ensaio de rollback em produção.
3. Fornecer a chave sandbox do Asaas e, depois, a de produção.
4. Aprovar os preços finais (seção 6 é sugestão) e o prazo do teste grátis.
5. Contratar a revisão jurídica (assembleia, ata, assinatura, LGPD, termos).
6. Contas das lojas e secrets de assinatura; registro da marca no INPI.
7. Conseguir os condomínios do piloto e um contador parceiro.
8. Decidir: manter ou retirar voto secreto e CondoConta.
9. Liberar certificados vencidos de outros sites da VPS (problema do `certbot renew`).

**Riscos:** validade jurídica da assembleia virtual; acesso de API em contas abertas pela administradora (PJBank); síndico com medo de responsabilidade; VPS compartilhada sobrecarregada; concorrentes com preço baixo e plano grátis (V3RCondo).

## 12. Fontes
Consultadas em 12 e 13/12/2026.
- Censo Condominial 2026 (Estado de Minas): https://www.em.com.br/mundo-corporativo/2026/08/7474336-censo-2026-revela-dados-do-mercado-condominial-brasileiro.html
- uCondo, R$ 800 milhões (Estado de Minas): https://www.em.com.br/economia/economia-digital/2026/04/7405308-gestao-digital-de-condominios-avanca-e-movimenta-rs-800-milhoes.html
- Taxa média R$ 516 (InfoMoney): https://www.infomoney.com.br/?p=3155414
- Inadimplência 12,5% (SBT News): https://sbtnews.sbt.com.br/noticia/brasil/inadimplencia-em-condominios-chega-a-12-5-no-brasil
- Quanto cobra a administradora (Group Software): https://www.groupsoftware.com.br/blog/quanto-cobrar-para-administrar-condominio/
- Autogestão condominial (Group Software): https://www.groupsoftware.com.br/blog/autogestao-condominial/
- uCondo, preços: https://www.ucondo.com.br/blog/ucondo-e-confiavel-conheca-o-aplicativo-para-condominio-ucondo
- V3RCondo: https://v3rcondo.com.br/
- CondomaisApp: https://condomais.app.br/
- BRCondominio: https://www.brcondominio.com.br/
- SíndicoNet PRO: https://sindiconet.com.br/assine
- b2bstack, comparação Superlógica: https://www.b2bstack.com.br/compare/condominio-auto-gestao-vs-superlogica-condominios
- Documentos do repositório: `docs/PLANO-DE-NEGOCIO.md`, `docs/PRD.md`, `docs/ACEITE.md`, `docs/ESTADO-ATUAL.md`, `docs/REVISAO-LANDING.md`, `CLAUDE.md`.
