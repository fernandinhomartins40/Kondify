# Critérios de aceite (PRD §19): evidências

Situação em 29/11/2026, fim da **Onda 0** (fundação). Legenda: ✅ atendido, com teste ou comando como evidência · 🟡 base pronta na Onda 0, falta o módulo · ⬜ ainda não iniciado. Cada item recebe a evidência final (teste ou comando) quando a tarefa responsável fechar, como no Fuse Aprova.

**Resumo: 6 ✅ · 12 🟡 · 12 ⬜** (30 itens). Fechados na Onda 1 até agora: itens 1–5 (A2, acesso) e 26; os demais dependem dos módulos.

## Como reproduzir

| O quê | Comando |
| --- | --- |
| Lint, tipos e testes (PGlite) | `pnpm lint` · `pnpm typecheck` · `pnpm test` |
| Banco, API e worker num Postgres 16 real | `TESTE_DATABASE_URL=postgres://usuario:senha@localhost:5432/postgres pnpm --filter @kondify/db test` (idem `@kondify/api`, `@kondify/worker`) |
| Cobertura de `packages/shared` | `pnpm --filter @kondify/shared cobertura` |
| Fim a fim (Playwright) | `pnpm --filter @kondify/e2e exec playwright install chromium` e `pnpm e2e` |
| Bundle do app sem rotas proibidas | `pnpm --filter @kondify/web build:app` |
| Imagens | `docker compose -f deploy/docker-compose.yml -f infra/docker-compose.build.yml build` |

---

## Isolamento e acesso

| # | Critério | Situação | Base na Onda 0 / tarefa |
| --- | --- | --- | --- |
| 1 | Teste automatizado percorre todas as rotas de condomínio e confirma 403/404 ao acessar recurso de outro condomínio (com RLS ativo) | ✅ | `apps/api/test/isolamento.test.ts` (A2): gerado de `rotasDeCondominio()`, TODAS as rotas de membro com `X-Condominio` alheio → 403 `condominio_invalido` (com 2FA e reautenticação válidos, para só o condomínio falhar) e controle positivo; recurso de outro condomínio pelo id → 404 pelo RLS (`arquivoBaixar`, dentro de `comCondominio`). Roda no PGlite e com `TESTE_DATABASE_URL` (Postgres 16 real). As rotas novas das A5–A12 entram no teste sozinhas; cada módulo acrescenta o caso "recurso pelo id" das suas rotas. |
| 2 | Síndico, subsíndico, conselheiro, administrativo e contador não acessam dados financeiros sem 2FA ativo | ✅ | `apps/api/src/http/guardas.ts` (`exigir2fa`, D7/D21); `apps/api/test/acesso.test.ts` › "2FA": 403 `2fa_obrigatorio` em todas as rotas do contador sem TOTP, sessão parcial (`2fa_pendente`) até o código, superadmin com 2FA. |
| 3 | Ações críticas exigem reautenticação nos últimos 10 min | ✅ | `exigirReautenticacao` + `POST /auth/reautenticar` (senha + TOTP); `acesso.test.ts` › "reautenticação (10 min)": 403 `reautenticar` antes, liberado depois, 403 de novo após 11 min. |
| 4 | Rate limit persiste após reinício da API; login bloqueia por conta após 5 falhas | ✅ | `apps/api/src/servicos/ratelimit.ts` (`tentativas_acesso`); `acesso.test.ts` › "login (R1-08)": 11ª tentativa do IP → 429 depois de recriar o app, conta bloqueada após 5 falhas (também após recriar o app), bloqueio progressivo; "2FA": 5 códigos errados → 15 min. |
| 5 | Login, cadastro e recuperação não revelam existência de e-mail/CPF | ✅ | `acesso.test.ts` › "login" (mesma resposta para e-mail inexistente e senha errada; bloqueio igual), "recuperação de senha" (resposta idêntica, token de uso único com hash), "convite" (CPF duplicado não gravado nem revelado; convite não troca senha de conta existente). |

## Financeiro

| # | Critério | Situação | Base na Onda 0 / tarefa |
| --- | --- | --- | --- |
| 6 | Rateio por fração ideal: soma = total, centavo a centavo (teste de propriedade com 10 mil cenários) | 🟡 | Rateio pelo maior resto (`packages/shared/src/financeiro/rateio.ts`) com teste de propriedade de 10 mil cenários (`financeiro.test.ts`). Falta ligar à geração de cobranças (**A6**). |
| 7 | Multa ≤ 2%; juros pro rata die em fronteiras de mês e ano bissexto; feriados móveis 2026–2035 | 🟡 | Feriados móveis 2026–2035 testados (`feriados.test.ts`); multa > 2% recusada por `ConfiguracoesCondominio` (`contratos.test.ts`); `diasEntre`/bissexto em `datas.test.ts`. Encargos (`financeiro/encargos.ts`): multa ≤ 2%, juros pro rata die, próximo dia útil, fronteiras de mês e bissexto testadas. Segunda via em `financeiro/acordos.ts`. |
| 8 | Lançamento não pode ser editado nem apagado; estorno gera lançamento oposto; mês fechado recusa lançamento com data dele | 🟡 | Trigger e REVOKE testados (`banco.test.ts` › "lançamento imutável e mês fechado"); contrato sem PATCH/DELETE em `/lancamentos`. **A6** (estorno). |
| 9 | Webhook duplicado não baixa duas vezes; valor divergente gera pendência; estorno de uma cobrança não altera outra | ⬜ | `eventos_bancarios (provedor, id_evento)` único. **A7**. |
| 10 | Ciclo completo com o `simulado`: gerar → aprovar → registrar → pagar → baixar → fechar → prestação → aprovação → `/m/transparencia` | ⬜ | **A6, A7, A11, A12** + E2E (Onda 3). |
| 11 | Despesa acima do limite só vai a `aprovada` com o número de aprovações; conselheiro-fornecedor bloqueado | ⬜ | `aprovacoes` com unique por membro. **A6**. |
| 12 | Acordo gera parcelas, marca originais `em_acordo` e volta ao vencido na quebra | 🟡 | Regras puras prontas (`financeiro/acordos.ts`: simulação, quebra após 30 dias, saldo remanescente). Falta gravar no banco (**A6**). |
| 13 | Importação da planilha modelo grava tudo ou nada, com erros por linha | ⬜ | Contratos `ImportacaoPreview*`. **A5**. |

## Conector bancário

| # | Critério | Situação | Base na Onda 0 / tarefa |
| --- | --- | --- | --- |
| 14 | Cada adaptador tem testes com fixtures (registro, consulta, cancelamento, webhook válido e inválido) | 🟡 | `packages/bancos/test/*.test.ts` + `packages/bancos/fixtures/<banco>/` cobrem simulado, Sicredi, PJBank, Cora, Efí, CondoConta (falha fechado), CNAB 240/400. Falta conferir os contratos na documentação oficial/homologação (D23, D25) e obter o contrato da CondoConta. **A3**. |
| 15 | CNAB 240 e 400: remessa confere com layout; retorno baixa as cobranças certas | 🟡 | `packages/bancos/test/cnab.test.ts`: remessas 240 (todos os bancos) e 400 (Bradesco, Itaú) conferidas posição a posição e contra referência; retornos de exemplo geram os eventos certos com valor pago em centavos (D26). Falta a baixa no banco de dados (**A7**) e a validação com arquivo-teste de cada banco. |
| 16 | Credencial bancária nunca aparece em resposta, log ou dump em claro | 🟡 | `credenciais_cifradas` + redação de logs (`apps/api/test/saude.test.ts` › "logs ocultam segredos"); contrato de resposta só com `camposPreenchidos`. **A2** (cifra), **A7** (teste que grepa logs e dump). |

## Assembleia e assinatura

| # | Critério | Situação | Base na Onda 0 / tarefa |
| --- | --- | --- | --- |
| 17 | Quórum por fração e por unidade, com procurações e bloqueio de inadimplente | 🟡 | Regras puras e casos de referência em `quorum/quorum.test.ts`. Falta a apuração na API (**A8**). |
| 18 | Voto secreto não liga voto a identidade no banco | 🟡 | `votos_secretos` sem unidade/usuário/horário (D12). **A8** (teste). |
| 19 | SSE atualiza presença, fila de fala e resultados em < 2 s em teste E2E | ⬜ | Contrato `EventoAssembleia`, nginx sem buffer (D4). **A8** + E2E. |
| 20 | Documento assinado: hash confere, manifesto anexado, `/verificar/:codigo` valida; alterado não valida | 🟡 | Trigger de imutabilidade do documento assinado e `assinaturas` imutáveis (migração 0001). **A8**. |

## Comunidade e operação

| # | Critério | Situação | Base na Onda 0 / tarefa |
| --- | --- | --- | --- |
| 21 | Encomenda registrada notifica o morador (e-mail/push) e a retirada fica registrada | ⬜ | **A9, A11, A12**. |
| 22 | Reserva respeita regras e lança a taxa na próxima cobrança | ⬜ | **A9, A6**. |
| 23 | Morador nunca vê dívida de outra unidade em nenhuma tela ou endpoint | ⬜ | `TransparenciaResposta` sem unidade; contrato do teste "morador e porteiro nunca acessam rotas do financeiro". **A6, A12** + teste dedicado. |

## PWA e app

| # | Critério | Situação | Base na Onda 0 / tarefa |
| --- | --- | --- | --- |
| 24 | PWA instalável, Lighthouse PWA ok, `sw.js` e `index.html` sem cache, assets imutáveis | 🟡 | Manifest, SW (`registerSW.js` externo, sem script inline) e cabeçalhos de cache no nginx prontos; A4 entregou o design system, as áreas e as telas de conta com CSP `'self'` (sem `style`/script inline, D30–D32). Falta a medição do Lighthouse na Onda 3. |
| 25 | Workflows Android (AAB + APK) e iOS (TestFlight ou simulador sem secrets) passam | ⬜ | Workflows copiados do Fuse Aprova e projeto nativo com `br.com.kondify.app`. Rodar à mão na Onda 3. |
| 26 | Build `app` sem cadastro de condomínio, assinatura do SaaS nem `/super` | ✅ | Telas só do site em `apps/web/src/soweb/`, trocadas por stubs no `--mode app` (D31); `scripts/verificar-bundle-app.mjs` roda em `build:app` e no CI e reprova qualquer rota proibida fora dos contratos da API; teste `soweb.test.tsx` cobre os stubs. As tarefas seguintes mantêm telas só do site em `soweb/`. |

## Qualidade, segurança e infra

| # | Critério | Situação | Base na Onda 0 / tarefa |
| --- | --- | --- | --- |
| 27 | `packages/shared` com 100% de linhas; lint, tipos e testes verdes; E2E verde | 🟡 | Hoje: 100% de linhas e funções em `shared` (`pnpm --filter @kondify/shared cobertura`), lint/tipos/testes verdes, E2E de fumaça verde. Fecha quando A1 terminar as regras. |
| 28 | Gates de segurança do CI verdes: gitleaks, audit sem high/critical de produção, Semgrep, Trivy | ⬜ | Job `seguranca` no workflow; `pnpm audit --prod` limpo localmente (D16). Confirmar no primeiro run. |
| 29 | Revisão de segurança com as skills sem ALTO/CRÍTICO em aberto | ⬜ | Onda 4 (D17). |
| 30 | Deploy na VPS dentro do orçamento, saúde ok, rollback testado, backup + restore ok | ⬜ | Limites do plano §10.1 no compose; medição na Onda 3 (`docs/VPS.md`). |
