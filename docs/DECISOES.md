# Decisões de implementação

Registro das decisões tomadas onde o PRD, o plano e o `CLAUDE.md` divergem ou não cobrem o caso (formato do Fuse Aprova). Datas no fuso America/Sao_Paulo.

## D1. Espelho do Fuse Aprova (29/11/2026, plano §2)
- Stack, estrutura, convenções, scripts de deploy, Dockerfiles, nginx, backup, workflows de CI e de app foram **copiados** de `fernandinhomartins40/fuseaprova` (clonado em `/tmp/fuseaprova`, somente leitura, fora do commit) e adaptados só onde o mapa do plano §2.1 manda.
- Monorepo pnpm + Turborepo, TypeScript estrito, ESM, `moduleResolution: NodeNext`, imports relativos com `.js`. Os pacotes internos exportam o fonte pela condição `@kondify/source` (D4 do Fuse Aprova) e o `dist/` como padrão.
- Testes de banco com PGlite e uma segunda rodada no Postgres 16 real no CI (lição R5-05 do Fuse Aprova).
- `packages/crawler` do Fuse Aprova não existe aqui; no lugar entra `packages/bancos` (tarefa A3).

## D2. Identidade Kondify e porta 3700 (29/11/2026, plano §1)
- Nome Kondify, slug `kondify`, pacotes `@kondify/*`, prefixo de variáveis `KONDIFY_`, domínio canônico `www.kondify.com.br` com 301 do apex `kondify.com.br`, porta local `127.0.0.1:3700`, app ID `br.com.kondify.app`.
- `deploy/deploy.sh` e `deploy/setup-host.sh` **recusam** as portas 3500 (fusai) e 3600 (fuseaprova) e conferem se a 3700 está livre ou é do próprio projeto.
- Mesma VPS do Fuse Aprova: `VPS_HOST`, `VPS_USUARIO` e `VPS_HOST_FINGERPRINT` copiados do `deploy.yml` de lá e `.github/vps_known_hosts` em cópia exata. Secret única do deploy: `DEPLOY_SSH_KEY` (a mesma chave privada de deploy do Fuse Aprova).
- Pastas `/root/kondify/{deploy,backups,arquivos,estado}`, projeto compose `kondify`, containers `kondify-*`, rede `kondify-interna`, volume `kondify-pgdata`, site do nginx `kondify.com.br`, rótulo `com.kondify.projeto=kondify` (a limpeza de imagens filtra por ele e pelo prefixo do GHCR).
- O e-mail padrão do certbot no workflow é o mesmo do Fuse Aprova (já público naquele repositório); pode ser trocado no "Run workflow".

## D3. Fila de jobs no Postgres (plano §6.2)
- Sem Redis. Tabela `jobs` com `status`, `tentativas`, `max_tentativas` (8), `executar_em`, `bloqueado_ate` (lease) e `chave_unica` (deduplicação). O worker pega lotes com `SELECT … FOR UPDATE SKIP LOCKED`, backoff exponencial, e os jobs que esgotam as tentativas ficam `morto` (dead-letter visível em `/super/jobs`). A API só enfileira.
- `jobs` tem RLS (coluna `condominio_id` opcional): a API enfileira com o `condominio_id` do contexto; jobs de plataforma (sem condomínio) só pelo papel `kondify_plataforma`.
- Onda 0: tabela, índice `(status, executar_em)` e a agenda completa do PRD §13.4 em `apps/worker/src/agenda.ts`; o processamento é da tarefa A11.

## D4. SSE na assembleia (plano §6.3)
- `GET /api/assembleias/:id/eventos` com `text/event-stream` (contrato `EventoAssembleia` em `packages/shared/src/api/assembleias.ts`), heartbeat de 25 s, até 3 conexões por usuário, publicação via `LISTEN/NOTIFY`.
- O nginx do container e o site do nginx do host já têm a `location` dessa rota com `proxy_buffering off` e `proxy_read_timeout 1h` (a regex com `{36}` precisa estar entre aspas no nginx; o `nginx -t` do build pegou isso).

## D5. Vídeo da assembleia externo (PRD §9.2)
- A sessão ao vivo usa link externo (Jitsi, Meet, Zoom) informado no edital; o banco e o contrato só aceitam `https://` (`CHECK` em `assembleias.link_video` e `startsWith` no Zod). Vídeo embutido auto-hospedado fica fora da 1.0.

## D6. Assinatura eletrônica própria, sem biometria (PRD §9.5)
- Assinatura eletrônica avançada própria: sessão autenticada (+2FA quando exigido) + código de 6 dígitos por e-mail/WhatsApp (10 min, 5 tentativas; `codigos_assinatura` guarda só o hash) + aceite explícito do hash SHA-256. Evidências em `assinaturas.evidencias`; `assinaturas` e documentos assinados são imutáveis (trigger e REVOKE na migração 0001).
- Sem biometria facial (dado sensível, LGPD). Gov.br/ICP-Brasil fora da 1.0.
- **Pendência do dono:** validar o modelo com advogado, inclusive para registro de ata em cartório.

## D7. 2FA em toda rota de condomínio para os papéis de gestão (29/11/2026)
- O PRD §3 exige 2FA "antes de qualquer ação com dados financeiros" para síndico, subsíndico, conselheiro, administrativo e contador. Para não depender de marcar rota a rota o que é "financeiro", a guarda `membro` aplica `exigir2fa` em **todas** as rotas de condomínio quando o papel do usuário naquele condomínio está em `PAPEIS_COM_2FA` (`packages/shared/src/papeis.ts`). Morador e porteiro não precisam de 2FA (opcional no perfil).
- Criar condomínio (`POST /condominios`) exige 2FA ativo (`login` com `doisFatores`), porque o criador vira síndico.
- Reautenticação (senha + TOTP há no máximo 10 min) marcada no contrato de cada ação crítica; o teste de contrato confere a lista do PRD §3.

## D8. Feriados: nacionais + dias sem expediente bancário (29/11/2026)
- `packages/shared/src/feriados/` tem os 9 fixos nacionais (inclui 20/11, Lei 14.759/2023) e, a partir da Páscoa, Sexta-feira Santa (nacional), Carnaval (segunda e terça) e Corpus Christi. Carnaval e Corpus Christi não são feriados nacionais em lei, mas não têm expediente bancário (calendário da Febraban); como a regra do PRD §7.3 é de **pagamento** sem encargos, eles contam como dia não útil (`tipo: 'bancario'`).
- Feriados estaduais e municipais ficam fora da 1.0.

## D9. Asaas e bancos: nada de endpoint inventado (29/11/2026)
- A Onda 0 só cria o envelope: contratos `AsaasWebhookCorpo`, `ConexaoBancariaEntrada` (credenciais como mapa de textos cifrado) e `ProvedorBancario` no PRD §8.2. Os endpoints, campos e eventos exatos são conferidos na documentação oficial **pelas tarefas A3 (bancos) e A10 (Asaas)**, que registram aqui a versão da API usada.
- `deploy/asaas-webhook.sh` foi copiado do Fuse Aprova (endpoints `GET/POST /v3/webhooks` e `PUT /v3/webhooks/{id}` conferidos lá em 24/10/2026) e só deve ser usado depois que a A10 conferir a lista de eventos da assinatura recorrente.

## D10. Upload genérico `POST /arquivos` (29/11/2026)
- O PRD cita anexos em muitos módulos (notas, laudos, fotos, PDFs). Em vez de multipart em cada rota, há um upload único (`arquivoEnviar`) que valida magic bytes e limites por tipo, grava com nome aleatório fora do webroot e devolve um id; as rotas dos módulos recebem só ids (`anexoIds`, `arquivoId`). Download sempre pela API com autorização e X-Accel-Redirect (`/arquivos-protegidos/` no nginx).

## D11. Banco: tabelas e colunas além do PRD §16 (29/11/2026)
Marcadas com "extra" em `packages/db/src/schema/tabelas.ts`:
- `tokens_senha` (recuperação de senha, hash, uso único), `arquivos` (uploads), `importacoes`, `garantidoras` (PRD §7.10), `exportacoes` (PRD §7.11), `documento_signatarios`, `votos_secretos` (D12), `mensagens_assembleia` (chat), `livro_portaria`.
- `usuarios.preferencias` (notificações), `condominios.transicao` (checklist), `condominios.requisitos_assembleia_em`, `cobrancas.origem_acordo_id`, `lancamentos.cobranca_id`, `lancamentos.justificativa` (estorno).
- `condominio_id` também nas tabelas filhas (`cobranca_itens`, `rateio_parcelas`, `orcamento_itens` etc.), para o RLS valer em todas sem join.
- Enums como `text` + `CHECK` gerados das listas de `packages/shared/src/dominio.ts`; mudou a lista, gera migração nova.

## D12. Voto secreto não liga voto a identidade (PRD §9.3)
- Item secreto: `votos` guarda unidade, peso e um comprovante de participação com `opcao = NULL`; a escolha vai para `votos_secretos` **sem unidade, usuário nem horário**. Consequência: voto secreto não pode ser trocado depois de dado (trocar exigiria ligar a escolha à unidade). Itens abertos continuam com troca até o encerramento (fica o último, histórico com `substituido_em`).

## D13. Imagens e nginx (29/11/2026, plano §10.2)
- Runtime das imagens api e worker sem devDependencies: `turbo prune` + `pnpm deploy --prod --legacy` (os pacotes internos declaram `files: ["dist", ...]` para o empacotamento levar o compilado). A imagem da api não tem pnpm nem corepack; o serviço `migrate` roda `node node_modules/@kondify/db/dist/cli/migrar.js`.
- PGlite virou devDependency de `@kondify/db` e é carregado sob demanda (`conectar` é assíncrona): não entra na imagem de produção.
- Web: assets pré-comprimidos em **gzip** no build com `gzip_static on`. Brotli ficou de fora porque a imagem oficial `nginx-unprivileged` não traz o módulo e compilar módulo próprio foge do "idêntico ao Fuse Aprova".
- Containers com `cap_drop: [ALL]`, `no-new-privileges`, `read_only` com `tmpfs` em `/tmp` (api, worker, nginx, migrate). O postgres recebe só `CHOWN, DAC_OVERRIDE, FOWNER, SETGID, SETUID`, necessárias ao entrypoint oficial.
- `Permissions-Policy` com `camera=(self)`: a portaria lê o QR do convite de visitante pela câmera (PRD §10.5).

## D14. Papéis e usuários do banco (29/11/2026, plano §6.1)
- Migração 0001: papéis `kondify_aplicacao` (rotas de condomínio, política `condominio_id = current_setting('app.condominio_id')`) e `kondify_plataforma` (auth, /super, webhooks, worker), ambos NOLOGIN/NOINHERIT/NOBYPASSRLS. A função `kondify_aplicar_rls()` aplica privilégios e políticas em toda tabela com `condominio_id`; migrações futuras que criarem tabelas devem chamá-la (o teste `packages/db/test/banco.test.ts` falha se uma tabela ficar sem RLS).
- `deploy.sh` cria os logins: `kondify_api` (NOINHERIT, sem BYPASSRLS, membro dos dois papéis com `WITH INHERIT FALSE, SET TRUE`: sem `SET LOCAL ROLE` não enxerga nada) e `kondify_backup` (`pg_read_all_data` com `WITH INHERIT TRUE` + BYPASSRLS, transação só leitura, usado pelo `pg_dump` do worker; a URL fica em `deploy/worker.env`, lida só pelo worker, para a api nunca receber a credencial com BYPASSRLS). No Postgres 16 a herança é da concessão, não só do papel: sem o `WITH INHERIT TRUE` o `pg_dump` falhava (achado na simulação local do deploy). Migrações rodam com o usuário dono (`DATABASE_URL_MIGRACAO`, só em `postgres.env`).
- A aplicação não lê colunas de segredo de `usuarios` (GRANT por coluna) nem tabelas de sessão, rate limit e tokens.
- `pg_stat_statements` carregado no postgres (R5-12) e a extensão criada pelo `deploy.sh`.

## D15. Backup cifrado com age (29/11/2026, lição R1-14)
- `infra/backup/backup.sh` valida o dump com `pg_restore --list` e cifra dump e tar dos arquivos com `age -r $BACKUP_CHAVE_PUBLICA` (`.age`). A chave privada fica só com o dono; restore e teste de restore decifram com `AGE_IDENTIDADE`.
- Sem `BACKUP_CHAVE_PUBLICA` o backup sai **sem cifra** (melhor do que não ter backup), o `ULTIMO_BACKUP` marca `cifrado=nao` e o `deploy.sh` lista a variável como pendência do dono.
- Backup diário às 04:15 (o do Fuse Aprova é às 03:30), 14 diários e 8 semanais.

## D16. Versões das dependências de produção (29/11/2026, lição R1-07)
- O `pnpm audit --prod` acusou avisos HIGH nas versões herdadas do Fuse Aprova. Ficaram: Fastify 5.12, `@fastify/helmet` 13, `@fastify/cookie` 11, Drizzle ORM 0.45, **Zod 4.6** (contratos migrados: `prefault` nos objetos com padrões, `partialRecord`, `z.config({ customError })` para as mensagens em português), React Router 7.18, node-cron 4.6. Audit de produção limpo.
- Dependências novas previstas no plano (pdf-lib, TOTP, XLSX) entram com justificativa nas tarefas que as usarem.

## D17. Skills de segurança da Trail of Bits (29/11/2026, plano §9.3)
- Este ambiente (Claude Code em sessão na nuvem) não tem o comando de marketplace de plugins (`/plugin marketplace add trailofbits/skills` ou `codex plugin marketplace add`), então as skills `static-analysis`, `insecure-defaults`, `sharp-edges` e `differential-review` **não foram instaladas** nesta onda.
- No lugar: revisão manual do diff com o roteiro do plano §9 (autorização, SQL, segredos em log, validação de entrada, webhooks, uploads, SSRF), as regras próprias do Semgrep (`.semgrep/kondify.yml`, validadas localmente com Semgrep 1.187) e os gates do job `seguranca` do CI. As tarefas seguintes que rodarem num ambiente com suporte a plugins devem instalar as skills (lendo o `SKILL.md` de cada uma antes).

## D18. Seed de desenvolvimento (29/11/2026)
- Dois condomínios fictícios (Residencial Jardim das Flores, 8 unidades em 2 blocos; Edifício Aurora, 6 unidades), frações somando 1,000000, 9 usuários com papéis variados (um síndico que também é morador em outro condomínio, para o seletor), plano de contas padrão, contas, cobranças de 2026-11 (2 pagas com lançamento), despesa, comunicado, área comum e uma AGE convocada. E-mails `@kondify.test`, CNPJs fictícios com dígito válido.
- Idempotente: UUID v5 a partir de chaves legíveis e `ON CONFLICT DO NOTHING`. Recusa `NODE_ENV=production`. Usuários nascem sem senha; `SEED_SENHA_HASH` (argon2id) define uma senha comum em dev quando a tarefa A2 trouxer o hash.

## D19. Interface mínima e marca provisória (29/11/2026)
- A Onda 0 tem só a landing (`/`), `/entrar` e a página de não encontrada; o design system é da tarefa A4. Fontes do sistema (sem fonte externa). Logo provisório em SVG (`apps/web/public/icons/logo.svg`), de onde saem os ícones da PWA e, com `pnpm --filter @kondify/mobile assets -- --provisorios`, os do app nativo.

## D20. Só a branch `main`; sem Dependabot (29/11/2026, decisão do dono)
- O repositório tem só a branch `main`: o trabalho é commitado e enviado direto nela (cada push dispara o deploy).
- O Dependabot (plano §9.2) foi removido porque cria uma branch por atualização. No lugar: o gate `pnpm audit --prod --audit-level high` do job `seguranca` em todo push e uma revisão manual das versões (`pnpm outdated`) a cada onda.

## D30. QR code do TOTP gerado no aparelho com `uqr` (29/11/2026, tarefa A4)
- `/2fa/configurar` desenha o QR do `otpauth://` localmente: o segredo nunca vai para serviço de terceiros nem CDN. Dependência: **`uqr` 0.1.3** (unjs, MIT, sem dependências, ESM, ~80 kB descompactado, só a função `encode`). Escrever um codificador QR próprio (Reed-Solomon, máscaras, versões) seria mais código para manter e testar do que o ganho.
- O QR vira um único `<path>` SVG montado no React (sem `innerHTML`, sem `style` inline, compatível com a CSP `style-src 'self'`). A chave também aparece em texto, em grupos de 4, para digitar à mão.

## D31. Verificador do bundle do app ignora só os contratos da API (29/11/2026, tarefa A4)
- O cliente HTTP da PWA importa o registro `ROTAS` de `@kondify/shared/api`, que traz os caminhos da API de assinatura e `/super` como `caminho:"/super/..."`. Não são telas: o app nunca os chama nem os mostra. `scripts/verificar-bundle-app.mjs` passou a ignorar **apenas** ocorrências precedidas de `caminho:`; qualquer outra (`path`, `to`, `href`, `Navigate`, constantes) continua reprovando o build. Para não mascarar UI, os itens de menu da web usam `para` (não `caminho`).
- As telas só do site ficam em `apps/web/src/soweb/` (`rotas.tsx`: landing, `/precos`, `/novo-condominio`, `/assinatura`, `/super`; `destinos.tsx`: `ROTA_SUPER`, links de assinatura e cadastro). No `vite build --mode app` um alias troca esses módulos por `rotas.app.tsx`/`destinos.app.tsx` (mesma ideia do `nativo.site.ts` do Fuse Aprova); a raiz do app vai para `/entrar`.

## D32. Sessão, condomínio ativo e guardas na PWA (29/11/2026, tarefa A4)
- Condomínio ativo: guardado em `localStorage` (`kondify:condominio`, só UUID) como conveniência do aparelho e enviado em `X-Condominio` **só** nas rotas com guarda `membro`. Se o usuário não pertence mais ao condomínio guardado, a PWA usa o primeiro de `GET /me`. Trocar no seletor limpa todo o cache do TanStack Query (menos `/me`); sair da conta apaga o condomínio ativo e o cache.
- Guardas da PWA espelham as da API (que decide de verdade): `/gestao` para síndico, subsíndico, conselheiro, administrativo e contador (sem TOTP ativo → `/2fa/configurar`, D7); `/m` para morador; `/portaria` para o grupo `PORTARIA` (porteiro e também síndico, subsíndico e administrativo, como a API); `/p` para `ehPrestador`; `/super` para superadmin com TOTP (só no site). Sem permissão → `/inicio`, que leva à casa do papel (gestão > portaria > morador > prestador > `/sem-condominio`). `?voltar=` só aceita caminho interno.
- Cliente HTTP: 401 em rota não pública → `/entrar?voltar=`; 403 `2fa_obrigatorio` → `/2fa/configurar`; 403 `2fa_pendente` → etapa do código; 403 `reautenticar` → modal de senha + TOTP (`POST /auth/reautenticar`) e **uma** nova tentativa automática da mesma chamada (chamadas simultâneas compartilham o modal); 402 → aviso de assinatura vencida na área do condomínio. A resposta é validada com o schema da rota (campos fora do contrato são descartados); falha de contrato registra só o nome da rota no console, nunca o corpo.
- Design system próprio em `apps/web/src/ui` (CSS Modules sobre `styles/tokens.css`), fontes do sistema e ícones SVG no bundle (D19). Nada offline é gravado: `src/offline` só avisa quando o aparelho está sem rede.

## D22. Pacote `@kondify/bancos` e dependência `undici` (29/11/2026, tarefa A3)
- Adaptadores puros (sem banco de dados, credenciais já decifradas) em `packages/bancos`, com a interface `ProvedorBancario` do PRD §8.2. Acréscimos ao PRD, todos opcionais e compatíveis: `camposCredenciais` (o que a tela pede), `validacao` (`homologado`, `a_validar_em_homologacao`, `nao_documentado`), `validarWebhook(headers, corpoBruto, cred, consulta?)` (query string para o token da URL), `interpretarWebhook(corpo, headers?)` (a Cora manda o evento nos cabeçalhos), `gerarRemessa(itens, opcoes)` com dados do cedente e instrução por item (`registrar`, `baixar`, `alterar_vencimento`), `ErroBancario` com código e mensagem em pt-BR sem segredos, e `EventoBancario.exigeConfirmacao` (D24).
- **`undici` 8.12.4** (publicada em 05/11/2026; a 8.14 tinha 2 dias): o plano §6.4 pede undici, e o `fetch` nativo não aceita certificado de cliente por chamada sem o `Agent` do undici. Exige Node ≥ 22.19 (CI usa Node 22 atual, imagens Node 24). `pnpm audit --prod` limpo.
- HTTP (`src/http.ts`): só HTTPS, host exato da allowlist de cada adaptador, porta 443, sem usuário/senha na URL, segmentos de caminho codificados (`montarUrl`), sem seguir redirecionamento, timeout de 15 s (sinal + timeouts do agente), resposta limitada a 2 MiB, mTLS com um `Agent` por chamada (PEM ou PFX, `rejectUnauthorized: true`). Erros viram mensagens neutras (nunca corpo, cabeçalho ou credencial). Transporte injetável: os testes usam fixtures, sem rede.

## D23. Documentação oficial dos bancos inacessível nesta sessão (29/11/2026, tarefa A3)
- O ambiente da implementação (sessão na nuvem) bloqueou os hosts de documentação (`developer.sicredi.com.br`, `developers.cora.com.br`, `dev.efipay.com.br`; os demais nem foram tentados depois do bloqueio). Seguindo D9 e o PRD §8.3, cada adaptador foi implementado contra o contrato que se conhecia da documentação pública (conhecimento prévio, não conferido nesta data), com testes por fixtures, e marcado `validacao: 'a_validar_em_homologacao'` no código. **Antes de ligar qualquer adaptador em produção:** liberar o host de documentação, conferir endpoints, campos, status e eventos, ajustar as fixtures e registrar aqui a versão conferida.

## D24. Webhooks sem assinatura do banco: token na URL + confirmação por consulta (29/11/2026, tarefa A3)
- Simulado: HMAC-SHA256 do corpo bruto no cabeçalho `x-kondify-assinatura: sha256=<hex>`.
- Sicredi, PJBank, Cora, Efí e CondoConta não assinam o corpo (até onde documentado): o Kondify gera um token aleatório (≥ 32 caracteres; campo de credencial `tokenWebhook`, cifrado) e cadastra no banco a URL `…/api/webhooks/bancos/:provedor/:contaId?token=<token>` (ou o cabeçalho `x-kondify-token` onde o banco permitir cabeçalho próprio). A validação compara em tempo constante (SHA-256 dos dois lados + `timingSafeEqual`).
- Mesmo com token válido, esses eventos saem com `exigeConfirmacao: true`: a baixa só acontece depois de `consultarCobranca` com credencial confirmar situação e valor (plano §9.1.7, lição R1-04). A Efí manda só o token da notificação: `interpretarWebhook` gera um `aviso` e `buscarNotificacao(cred, token)` lê os eventos pela API (estes, autenticados, saem com `exigeConfirmacao: false`).
- **Pendência para A2/infra:** o token vai na query string; o nginx e os logs da API precisam omitir a query da rota `/api/webhooks/bancos/` (log sem `$args`/redação de `token`).
- Idempotência: `idEvento` do banco quando existe; senão SHA-256 determinístico dos campos do evento (CNAB: da linha do registro, então reenviar o mesmo retorno gera os mesmos ids).

## D25. Situação de cada adaptador (29/11/2026, tarefa A3)
| Adaptador | Contrato implementado (a validar em homologação) | Autenticação |
| --- | --- | --- |
| `simulado` | próprio, determinístico (banco 999, boleto e Pix com DVs e CRC válidos), `pagar()` gera o webhook assinado; recusa `NODE_ENV=production` sem `permitirDemonstracaoEmProducao` | HMAC |
| `sicredi` | API Cobrança v1: `POST /auth/openapi/token` (password + `x-api-key` + `context: COBRANCA`), `POST/GET /cobranca/boleto/v1/boletos`, `PATCH …/{nossoNumero}/baixa` e `…/data-vencimento`; sandbox em `/sb`; valores em reais | token OAuth |
| `pjbank` | Recebimentos: `/recebimentos/{credencial}/transacoes[/{pedido}]` com `X-CHAVE`, datas MM/DD/AAAA, reais em texto. Pendência do PRD: credencial de conta aberta pela administradora | chave |
| `cora` | Integração direta: `POST /token` (client_credentials, mTLS), `/v2/invoices` (centavos, `Idempotency-Key` derivada do id da cobrança), webhook nos cabeçalhos `webhook-event-*` | mTLS |
| `efi` | Cobranças v1: `POST /v1/authorize` (Basic), `POST /v1/charge/one-step` (centavos), `GET /v1/charge/:id`, `PUT …/cancel`, `PUT …/billet`, `GET /v1/notification/:token`; certificado opcional | OAuth |
| `condoconta` | **não documentado**: sem contrato público conhecido, o adaptador falha fechado (allowlist vazia, operações devolvem `nao_documentado`, webhook não gera evento) até a CondoConta fornecer a documentação | — |
| `cnab240`, `cnab400` | arquivos (D26) | — |

## D26. CNAB 240/400 e OFX (29/11/2026, tarefa A3)
- **CNAB 240:** padrão Febraban (header de arquivo/lote, segmentos P, Q e R na remessa; T e U no retorno) com código, nome, versões do layout e alinhamento do nosso número por banco (`src/cnab/layouts.ts`: Itaú, Bradesco, Santander, BB, Caixa, Sicoob). As variações específicas de cada banco (campos reservados, versão exata) ficam **a validar com o arquivo-teste do banco** na homologação da carteira.
- **CNAB 400:** layout próprio por banco; nesta versão **Bradesco e Itaú** (remessa tipo 0/1/9 e leitura do detalhe de retorno; DV do nosso número Bradesco em módulo 11 base 7). Santander, BB, Caixa e Sicoob usam CNAB 240 (o CNAB 400 deles devolve erro claro "use CNAB 240"). Multa no Itaú 400 exige registro tipo 2, não gerado: use CNAB 240 se precisar de multa no Itaú.
- O nosso número é do condomínio no CNAB (obrigatório no item); juros de mora vão como valor diário (taxa mensal ÷ 30, meio-par), multa em percentual (pontos-base) no segmento R / posição 66–70 do Bradesco 400. Datas de geração em America/Sao_Paulo. Remessas de referência em `packages/bancos/fixtures/cnab*/remessa-*-referencia.rem` (regravar só com `ATUALIZAR_REFERENCIAS=1` depois de conferir); retornos de exemplo montados campo a campo por um gerador independente. `fixtures/.gitattributes` preserva o CRLF.
- **OFX:** parser próprio (1.x SGML e 2.x XML, windows-1252 ou UTF-8), sem DTD/entidades externas (sem XXE), limite de 5 MiB e 50 mil transações, valores com sinal em centavos por texto, `idDeduplicacao` estável por conta + FITID.

## D21. Acesso e segurança da API: dependências e regras (29/11/2026, tarefa A2)
- **Dependências:** `@node-rs/argon2` 2.2.2 (argon2id, a mesma do Fuse Aprova; padrão m=19 MiB, t=2, p=1) e `@fastify/multipart` 10.1.8 (o upload único do D10; previsto no PRD §13). TOTP, cifra e hashes com `node:crypto`, sem dependência (TOTP testado com os vetores das RFCs 4226 e 6238).
- **Cifra:** AES-256-GCM `v<versao>.<nonce>.<tag>.<dados>` com AAD por registro (`totp:<usuarioId>`, `cpf:<usuarioId>`); rotação com `CHAVE_MESTRA_ANTERIOR`/`CHAVE_MESTRA_ANTERIOR_VERSAO` (só decifra). Tokens (sessão, recuperação, convite) e códigos de recuperação guardados como HMAC-SHA256 com `SESSION_SECRET`; CPF como HMAC com chave derivada da `CHAVE_MESTRA` (HKDF).
- **Rate limit (`tentativas_acesso`):** `por: 'ip' | 'usuario'` conta toda requisição em janela fixa; `por: 'conta'` conta só **falhas** e bloqueia pela janela ao atingir o máximo (TOTP: 5 erros → 15 min). Login: 10/15 min por IP (registro `ROTAS`) e 5 falhas/15 min por conta (HMAC do e-mail, vale igual para e-mail inexistente) com bloqueio progressivo 15, 30, 60 min… até 24 h. O último passo TOTP aceito fica em `tentativas_acesso` (`totp-passo:<usuarioId>`) até existir coluna própria.
- **Guarda `membro` e 2FA (D7):** se o usuário tem QUALQUER papel de `PAPEIS_COM_2FA` no condomínio, todas as rotas desse condomínio exigem 2FA (a conselheira que também é moradora precisa do 2FA até para ver a própria cobrança). Sem membro ativo ou header inválido: 403 `condominio_invalido`.
- **Assinatura vencida (402):** `inadimplente`, `suspensa` e `cancelada` bloqueiam as mutações; `piloto` vale até `piloto_ate` + 15 dias e `ativa` até `assinaturas_saas.proximo_vencimento` + 15 dias (dia em São Paulo). Rotas `livreDeAssinatura` e GET seguem liberadas.
- **Transações:** rotas `membro` rodam o handler em `comCondominio`; `superadmin`/`prestador` em `comPlataforma`; rotas públicas, de sessão e de login usam `ctx.plataforma(fn)` em transações curtas, porque a falha de login precisa ser gravada mesmo quando a resposta é erro (e o PGlite trava com transação aninhada).
- **Rotas sem handler:** 501 `{ erro: 'Esta funcionalidade ainda não está disponível.', codigo: 'nao_implementado' }`, sempre depois das guardas.
- **Convite para e-mail que já tem conta:** acrescenta o papel só com a senha atual da conta (o convite nunca troca senha). CPF já usado por outra conta não é gravado nem revelado (R1-08); fica na auditoria.
- **E-mail:** a API enfileira `email.enviar` em `jobs` (D3); o envio (Velomail/SMTP) é da A11, que deve apagar o payload (contém o link de recuperação) depois de enviar. Em teste, mailer em memória.
- **Download:** quem enviou e os papéis de gestão, conselho e contador baixam qualquer arquivo do condomínio; os módulos registram `verificadoresArquivo` para os arquivos que referenciam (ex.: anexo de comunicado para moradores). Sem permissão: 404.

## D33. Porta local 3800 (substitui a 3700 da D2)
- Consulta à VPS antes do primeiro deploy: a 3700 já é do container `fuseagencia-web` (site fuseagencia.com.br). O deploy do Kondify falharia.
- A 3800 estava livre: sem escuta, sem container (nem parado) e sem uso no nginx do host.
- `deploy.sh` e `setup-host.sh` agora recusam também a 3700.

## D34. Condomínio: regras e dependência (tarefa A5)
- **XLSX:** `saxen` 11.2.0 (MIT, sem dependências; não expande entidades externas) + `node:zlib`, com teto de 40 MB descompactados. Foram descartados `read-excel-file` (reserva memória pelo tamanho declarado no ZIP) e `exceljs` (maior e sem atualização desde 2024).
- **Membros:** revogar tira todos os papéis da pessoa, cancela os convites pendentes e limpa o responsável financeiro. Para tirar só um papel, use PATCH com `ativo: false`. A troca de síndico exige uma ata na pasta `atas`, assinada por todos; o sistema não confere se a ata elege aquela pessoa.
- **Último síndico:** `meExcluir` usa a mesma trava da troca, para o condomínio não ficar sem síndico.
- **Acesso de suporte:** só GET, sem SSE, com papel de conselheiro e 2FA. Cada requisição é auditada.
- **Importação:** moradores viram convites `expirado`, sem token, para o síndico enviar depois. O saldo inicial vira lançamento em "Saldos iniciais". Cobrança com nosso número fica `registrada` sem `provedor`; sem ele, fica `emitida`.

## D35. Financeiro: regras (tarefa A6)
- **Geração:** tudo ou nada por mês, sem refazer mês que já tenha cobranças canceladas. Cancelar rascunho libera reservas e multas; cancelar cobrança emitida, não.
- **Segunda via:** encargos sempre sobre o principal e o vencimento originais (sem multa sobre multa). O morador escolhe uma data em até 10 dias. "Vencida" é calculada na leitura.
- **Baixa:** toda baixa usa `baixarCobranca()` e todo lançamento usa `lancar()`. Valor divergente vira pendência crítica. Estornar um lançamento da baixa estorna todos os dela e reabre só aquela cobrança.
- **Fechamento:** não há lançamento futuro. Fechar um mês bloqueia também os anteriores, e só o último fechado pode reabrir (a prestação dele vira "devolvida"). Basta 1 conselheiro para aprovar a prestação.
- **Contas a pagar:** a exigência de aprovação é fixada no envio e conta por pessoa. Uma reprovação encerra. Criador e síndico não são impedidos de aprovar (o PRD não exige).
- **Acordos e garantidora:** na quebra, as parcelas abertas ficam vencidas e as cobranças originais continuam `em_acordo`. A cessão vale pela data de vencimento.
- **OFX:** valor igual e até 3 dias de diferença. Use só `lerExtrato()`, que barra arquivos feitos para travar o `lerOfx`.
- **Banco real:** até a A7, a cobrança sai sem boleto, com o motivo em `erroRegistro`. O `simulado` é recusado em produção.

## D36. Worker, Velomail e notificações (tarefa A11)
- **Velomail** (como a D37 do Fuse Aprova): `POST https://www.velomail.com.br/api/emails/send`, chave em `x-api-key`, e-mail puro em `from`, nome em `from_name` e `tracking_enabled: false`. A URL é fixa, sem seguir redirecionamento, com prazo de 15 s. O domínio do remetente precisa estar verificado no Velomail.
- **Falhas:** 400, 413 e 422 são definitivas; 401, 403, 429 e 503 são temporárias. Os demais 5xx, o prazo estourado e a conexão perdida são incertos. E-mail com resultado incerto só é repetido no mesmo provedor e pode duplicar; as demais notificações não são repetidas. SMTP é a alternativa, sempre com TLS e sem pool.
- **Fila:** lease de 5 min e 8 tentativas (esperas de 30 s a 32 min). O payload sai logo após o envio ou a falha definitiva; se as tentativas acabarem, em 24 h. A linha do dead-letter sai em 180 dias.
- **Régua:** um aviso por pessoa por dia, somando os condomínios; se houver mais de um, vale o de maior atraso e os outros não são reenviados. O valor só aparece no e-mail.
- **Retenção:** auditoria de `auth.*` e `2fa.*` por 1 ano e o resto por 5 anos; eventos de webhook processados por 180 dias, exceto os bancários ligados a pendência.
- **Desligamento:** `stop_grace_period: 35s` no worker, porque ele pode esperar até 30 s para terminar um envio.

## D37. Imagens finais atualizadas e sem npm
- O Trivy barrou a imagem da API: 6 alertas HIGH no Debian (linux-pam, zstd e zlib) e 6 no npm da imagem base, todos com correção disponível. Nenhum foi ignorado.
- API e worker rodam `apt-get upgrade` e não têm npm, corepack nem yarn; a web roda `apk upgrade`.
- `no-cache-filters: runtime` refaz o estágio final em todo build, para o cache não deixar correções novas de fora.

## D38. Imagem web com o nginx do Alpine (diferente do Fuse Aprova)
- O Trivy barrou a `nginxinc/nginx-unprivileged:1.28-alpine` (nginx 1.28.2): 19 alertas, 6 críticos. A linha 1.28 virou legada, essa imagem parou em fevereiro de 2026 e o `apk upgrade` não atualizava o nginx dela. A 1.30-alpine (1.30.6) ainda tinha falhas corrigidas na 1.30.7 e na 1.30.8.
- A imagem agora é `alpine:3.24` com o pacote `nginx` do Alpine (1.30.8 na data da troca), sempre na versão mais nova a cada build (D37).
- Continua sem root, com uid e gid 101 fixos (o grupo 101 lê os uploads pelo X-Accel), porta 8080, `SIGQUIT` e só `/tmp` gravável. A configuração principal fica em `infra/nginx/nginx.conf`.

## D39. Bancos (tarefa A7)
- **`@kondify/financeiro`:** pacote novo, sem Fastify nem dependência externa, com as regras de dinheiro que a API e o worker usam. Os caminhos antigos em `apps/api` só reexportam.
- **Conexões:** só o síndico lista e testa. A credencial e o certificado usam AES-256-GCM, com AAD por conexão e por parte. O certificado vai no corpo do pedido; se vier por `certificadoArquivoId`, a linha e o arquivo são apagados. Com boletos ativos, não dá para remover a conexão nem mudar os dados da conta.
- **Registro:** a cobrança é marcada antes da chamada ao banco. Sem resposta, só o PJBank permite consultar antes de tentar de novo; Sicredi, Cora e Efí criam pendência e nunca registram outra vez.
- **Vencimento em banco real:** cancela a cobrança e cria outra, com outro id. O boleto novo espera a confirmação do cancelamento.
- **Sem boleto:** cobrança com desconto de pontualidade (exceto parcela de acordo) ou sem responsável com CPF.
- **Webhook:** `:contaId` é o id da conexão, e a chave do evento inclui a conexão. Baixa estornada não é refeita por aviso com a mesma data.
- **CNAB:** o retorno confere banco e CNPJ e recusa arquivo repetido. A remessa sai pelo worker, com numeração travada. A consulta aos bancos roda a cada 2 h.

## D40. Assembleia e assinatura (tarefa A8)
- **Voto secreto desativado (501):** com o schema atual, `xmin`, ordem física, UUIDv7 e fração ligam o voto à unidade, contra a D12. Um contador por opção também revela votos quando se comparam backups. Só ativar depois de revisão de especialista.
- **Votação:** sem prazo no edital, termina 60 dias após o início. Com prazo publicado, não encerra antes. No instante exato do prazo, o voto já não vale. O worker encerra só os itens; a assembleia é encerrada pelo síndico. Se frações ou pesos mudarem no meio, a apuração para. A opção escolhida não vai para a auditoria.
- **Opções personalizadas:** a mais votada precisa atingir o quórum sozinha, e empate não elege.
- **Procuração:** perde o efeito se o outorgante deixar de ser proprietário. A digital só vale depois de assinada.
- **Ata e assinatura:** a ata fica `publica` desde a finalização, e editá-la invalida as assinaturas. O original não muda: a última assinatura cria uma nova versão com o manifesto e o original anexado. O código vai só por e-mail.
- **SSE:** o NOTIFY leva só ids. Sessão, 2FA e vínculo são conferidos antes de cada envio e a cada 25 s. O evento enviado a quem tem acesso inclui nomes na fila de fala e nome e texto no chat, como no contrato `EventoAssembleia`. Limites por processo: 3 conexões por usuário, 500 por assembleia e 1 h cada.

## D41. Comunidade, portaria e documentos (tarefa A9)
- **Documentos:** `gestao` = síndico, subsíndico e administrativo; `conselho` = também conselheiro e contador; `publica` = também moradores. O porteiro só vê a convenção e o regimento públicos. Quem vai assinar lê o documento. O morador não baixa o próprio nada consta, porque o documento não tem vínculo com a unidade.
- **Comunicados:** depois de publicado, só dá para fixar ou remover. Os destinatários do aviso são fixados no agendamento.
- **Ocorrências:** a privada é só do autor, do síndico e do subsíndico.
- **Multas:** uma defesa por notificação. Sem defesa, só pode ser mantida depois do prazo.
- **Reservas:** a trava é a linha da área, e reserva pendente já ocupa o horário. O limite é por área, unidade e mês em São Paulo. A taxa é fixada ao reservar, e a inadimplência é conferida só nesse momento. Com a taxa já cobrada, o morador não cancela; a gestão pode cancelar até o início, e a taxa continua.
- **Visitantes:** uma entrada por autorização. `visitanteValidar` já registra a entrada.
- **Manutenção:** o próximo vencimento conta da execução mais recente. O custo não gera lançamento.

## D42. Arquivos restritos, logs sem URL e desligamento (integração)
- **Arquivos:** o papel e o id já não bastam em `GET /arquivos/:id`. Para quem não enviou o arquivo, foto de ocorrência e arquivo de documento seguem a regra do próprio registro (`servicos/arquivosRestritos.ts`). A remessa CNAB (tem CPFs) nunca sai por essa rota, só pela rota dela, que audita o download.
- **Logs:** a API grava o modelo da rota, nunca a URL, porque o código do convite fica no caminho e o token do banco, na query. No nginx interno e no do host, o `error_log` do site usa `emerg`. Exceção conhecida: o bloco HTTP → HTTPS criado pelo certbot pode registrar um link aberto em `http://`. Cadastre webhooks só com `https://www`.
- **Desligamento:** o Node não fecha a conexão que nunca mandou um pedido, e ela segurava o desligamento por cerca de 69 s. A API agora a encerra no `preClose`, sem cortar pedidos em andamento. O problema apareceu nos testes com Postgres real e tem teste próprio em `saude.test.ts`.

## D43. Landing SaaS e identidade aprovada (30/11/2026)
- **Direção aprovada pelo dono:** petróleo `#173F46` e dourado `#C39443`, logo humanista com símbolo de comunidade e título visual “Seu condomínio. Nas suas mãos.”. A proposta de autogestão do PRD §18 permanece na descrição da página e nos benefícios. A paleta da landing é local ao CSS Module, sem alterar as áreas operacionais.
- **Assets:** SVGs derivados da matriz corrigida do kit V2 e fotos em WebP responsivo, exportados sem ampliar os mestres. Arquivos em `src/soweb/assets`, importados pelo Vite para não incluir marketing no build nativo. O script local `scripts/preparar-assets-landing.mjs` usa o `sharp` já existente; não é parte do build nem depende de `output` no CI.
- **Demonstração:** painel e celular em HTML/CSS, explicitamente ilustrativos, sem requisições a dados reais ou controles que aparentem operar o sistema. Sem clientes, depoimentos, preços ou certificações inventados.
- **Conversão:** “Conhecer o Kondify” apresenta a solução na própria página. O CTA final leva à criação de conta (`/cadastro`). A tabela de preços continua na rota existente, sem inventar tarifas na landing. Contato por e-mail só é exibido quando `VITE_SUPORTE_EMAIL` está configurado e tem formato válido.
- **Calculadora do PRD §5.1:** comparação informativa com dois custos mensais fornecidos pelo visitante. A estimativa de autogestão começa vazia e deve incluir plataforma e prestadores. Conversão decimal para centavos inteiros, sem tratar o resultado como tarifa, cobrança ou saldo do servidor. Não há coleta nem envio dos valores.
- **Acessibilidade:** navegação por teclado, menu mobile com Escape e retorno de foco, FAQ por `details/summary`, textos alternativos, dados da demonstração em tabela e anúncio do resultado da simulação. Sem fontes, ícones, rastreamento ou scripts externos; nenhuma dependência nova.

## D44. Petróleo e dourado em todo o sistema (30/11/2026, pedido do dono)
- **Cores:** petróleo `#173F46` é a primária e dourado `#C39443` é o destaque, em `tokens.css`, na PWA, nos e-mails, nos ícones e na abertura dos apps. Substitui a marca provisória da D19. Verde, amarelo e vermelho continuam indicando sucesso, alerta e erro.
- **Contraste:** 18 combinações conferidas (WCAG AA: 4,5:1 para texto e 3:1 para foco). Sobre o dourado, o texto usa `--cor-primaria-escura`; texto dourado usa `--cor-destaque-escura`. Não use texto branco sobre o dourado.
- **Logo:** `Marca` usa o mesmo `logo.svg` da landing. As matrizes dos ícones (kit V2) ficam em `apps/web/marca`. Para recriar os ícones da web, use `pnpm --filter @kondify/web icones`. Os dos apps saem de `pnpm --filter @kondify/mobile assets -- --provisorios`, que só cria as fontes que faltam em `apps/mobile/assets` (apague as antigas para recriá-las).
- **Ajustes na landing (D43), depois de abri-la no navegador:** espaços que sumiam no celular; a ilustração do celular cobria os valores da tabela (como na arte aprovada, agora só o gráfico aparece, e a tabela fica para leitores de tela); o símbolo da faixa do banco quase não aparecia. "Começar" leva a `/cadastro`.

## D45. Cadastro, assinatura, /super, cotações e IA (tarefa A10)
- **Cadastro:** a conta nasce sem senha. O link enviado por e-mail (24 h, uso único, guardado como hash) cria a senha e confirma o e-mail, que é exigido para criar um condomínio. A resposta é neutra, e uma conta existente nunca muda. Enquanto não existir `usuarios.email_confirmado_em`, a marca é o token usado com validade 9999-12-31. Quem entrou por convite confirma o e-mail em "Esqueci minha senha".
- **Asaas:** só o worker chama a API, nos hosts oficiais, sem seguir redirecionamento. Criação sem resposta nunca é repetida às cegas: fica visível no /super e trava um novo pedido. O webhook só avisa; faturas e situação vêm da consulta ao Asaas. Valor divergente não libera o acesso. **Não homologado.** A documentação oficial foi consultada em 30/11/2026 por leitor com resumo automático. Conferir no sandbox: assinatura removida no GET, filtro `externalReference`, `originalValue` e URL de produção.
- **Prazos:** 1º vencimento em 3 dias ou no dia seguinte ao fim do piloto. A escrita é bloqueada (402) a partir do 16º dia. Quem está bloqueado só volta com pagamento conferido ou por ação do superadmin.
- **/super:** nunca mostra payload de job. A visita de suporte é só leitura. Os erros por rota ficam em memória e zeram a cada deploy.
- **Cotações:** seguem a aprovação do PRD §7.6, e a escolha trava na 1ª aprovação. Contratar cria um só contrato e uma só conta a pagar, em rascunho, que passa por nova aprovação.
- **IA:** só rascunhos (ata sem presenças; comunicado e relatório com totais) e um assistente que lê apenas comunicados publicados para todos. Sem ferramentas. A máscara cobre dados estruturados, mas **não nomes nem endereços**.
- **`req.depoisDoCommit`:** faz o que depende de rede ou do papel da plataforma depois do commit; em caso de erro, é descartado.

## D46. Morador, portaria e push (tarefa A12)
- **`/m` mostra só o que é da própria pessoa**, mesmo para gestores. Na API `mInicio`, a regra é do servidor. Nas outras telas, o filtro do gestor é só visual.
- **Push:** `sw-push.js` entra por `importScripts`, abre só rotas da lista e não usa cache. O texto neutro depende do servidor. A inscrição sai do aparelho ao sair da conta.
- **Arquivos no app:** Filesystem e Share são usados pela ponte do Capacitor, sem dependência nova. O cache é apagado a cada novo arquivo e ao sair.
- **QR da portaria:** usa o `BarcodeDetector` do navegador, com código digitado como alternativa. Ainda não funciona no app.
- **Cadastro sem resposta:** a tela manda conferir a lista antes de repetir.

## D47. Dados do condomínio para morador e porteiro (integração)
- `condominioObter` só mostra as configurações reais a quem lê o financeiro (PRD §3). Para os outros papéis, só `ia` é real. O contrato exige o objeto inteiro, então os outros campos vêm com os **padrões**, que não podem ser exibidos como se fossem do condomínio. O ideal é uma resposta reduzida no contrato.
- O `Toast` cancela os timers ao sair da tela (um deles rodava depois do fim do teste e podia derrubar o CI). O verificador do app também procura `/cadastro` e `/prestador/convite`.

## D48. Chave do Asaas pela secret do GitHub (30/11/2026, pedido do dono)
- O dono mantém a chave na secret `ASAAS_API_KEY`. O workflow a envia pela entrada padrão do SSH, e o `deploy.sh` a grava no `.env` da VPS, entre aspas simples.
- Só aceita `$aact_prod_...` ou `$aact_hmlg_...`, e o prefixo define `ASAAS_BASE_URL`. Secret vazia, `PREENCHER` ou em outro formato mantém a configuração atual. Apagar a secret não remove a chave da VPS.
- O webhook só é configurado quando algo muda (a marca é um hash). A falha vira aviso, e o deploy seguinte tenta de novo.

## D49. Modelo único dos e-mails (30/11/2026, pedido do dono)
- Todo e-mail usa `montarEmail` (`@kondify/shared/emails`). O HTML e o texto saem dos mesmos blocos, com tudo escapado, assunto em uma linha e links só em https (http apenas em localhost). Sem script, fonte externa ou pixel de rastreio.
- A logo é o PNG `/emails/logo-v1.png`, gerado do SVG oficial com `pnpm --filter @kondify/web icones`. Ao trocar a arte, use um nome novo, por causa do cache. Com imagens bloqueadas, aparece o nome "Kondify" quando o programa de e-mail mostra o texto alternativo.
- No nginx, só `/emails/` usa `Cross-Origin-Resource-Policy: cross-origin`; o resto do site continua `same-origin`.

## D50. E-mails, painel do dono e acesso (tarefas A13 e A14, 01/12/2026)
- **E-mail na transação:** a API grava o `email.enviar` com `enfileirarEmail(tx, ...)` na mesma transação da ação. Saíram `deps.enviarEmail`, `Mailer` e o mailer em memória; os testes leem a fila.
- **Modelos:** todos ficam em `@kondify/shared/emails` (contas, condomínio, assembleia e plataforma), com o catálogo de exemplos fictícios usado pela prévia do /super. Um teste barra HTML de e-mail fora dessa pasta.
- **Avisos:** a notificação tem `caminho`, de uma lista fechada (`DESTINOS_AVISO`), e `obrigatorio`. Os avisos de segurança da conta vão sempre. O e-mail do edital vai sempre para os proprietários; os outros canais seguem as preferências. Push e WhatsApp continuam neutros.
- **Regra de acesso (ordem):** bloqueio manual, depois liberação manual vigente, depois as situações que limitam e, por fim, teste ou vencimento com tolerância (de 0 a 15 dias). O job e o Asaas nunca desfazem uma decisão manual.
- **Superadmin:** o primeiro é criado pela linha de comando na VPS (DEPLOY.md §1.6.1). A conta bloqueada usa `usuarios.bloqueado_ate` = 9999-12-31. `email_confirmado_em` entrou, e a marca antiga (D45) segue aceita durante a troca de versão.
- **Asaas (docs.asaas.com, 01/12/2026):** confirmados PUT de assinatura (forma, vencimento), PUT, DELETE, `receiveInCash` e `refund` de cobrança, além do GET de webhooks e de clientes. **O valor da assinatura não pode ser mudado pela API**: preço novo e recálculo por unidades viram pendência no painel. Sem endpoint para reenviar fatura (o Kondify envia o próprio e-mail). Estorno de boleto não existe na API.
- **Prévia de e-mail:** a rota `/api/super/emails/modelos/:modelo/previa` tem CSP própria (sandbox, sem script) e só pode ser aberta dentro do site. No nginx, só ela mantém esses cabeçalhos da API.
- **Limites:** "worker parado" não sai por e-mail (o worker é quem envia); aparece em Saúde. O e-mail de acesso de suporte concedido vem de uma varredura de hora em hora. A Saúde não mostra as migrações aplicadas, porque o papel da plataforma não lê `drizzle.__drizzle_migrations`.

## D51. Ambiente de demonstração em produção (01/12/2026)
- **Onde:** o usuário pediu dados de teste realistas e públicos no repositório. Como só existe o ambiente de produção, a demonstração mora nele, em dois condomínios marcados "(DEMO)", criados por `cli/demo.js` (docs/TESTES.md).
- **Senha pública:** as contas `@kondify.test` usam `Kondify@Demo2026`, guardada no código só como hash argon2id. Nenhuma delas é superadmin. Rodar o gerador de novo restaura a senha e desliga o 2FA.
- **E-mail:** `.test` é reservado (RFC 2606). O worker descarta esses envios antes do provedor (`ignorarDominioTeste`), para não gerar devoluções que prejudiquem a reputação do domínio no Velomail.
- **Risco aceito:** qualquer pessoa com a senha entra nos condomínios de demonstração e pode, por exemplo, convidar endereços reais ou usar a IA dentro do limite do plano. O botão de bloqueio no painel do dono corta tudo.

## D52. Link manual de convite e e-mail confirmado (pendências, 02/12/2026)
- **Problema:** com o link manual (`gerarLink`), quem tinha o link criava a conta com o e-mail do convite, sem provar que era dono dele.
- **Regra:** `convites.envio` guarda `email` ou `manual` (migração 0003, que marca os pendentes antigos pela auditoria). No aceite pelo link manual, **conta nova nasce sem senha**: o papel é dado, mas a senha só é criada pelo link de cadastro enviado ao e-mail do convite (24 h, uso único), o que confirma o endereço. Nenhuma sessão é aberta, e a resposta é `{ etapa: 'email' }`. Para conta existente, vale a senha dela, com o bloqueio do login. Reenviar o convite manda o token por e-mail e volta a `email`.
- `authConviteInfo` diz `confirmarEmail` para a tela esconder a criação de senha. Nome, telefone e CPF digitados por quem tem o link ficam na conta; o dono do e-mail pode corrigi-los no perfil.

## D53. Remessa CNAB pedida pela tela (pendências, 02/12/2026)
- `remessaCriar` não gera o arquivo: só põe na fila o job `banco.remessa` da conexão (o mesmo da remessa automática), porque o CPF do pagador não pode ser lido pelo papel da API (RLS). O worker escolhe as cobranças pendentes, e o arquivo aparece em `remessasListar`.
- Contrato: a entrada perde `cobrancaIds` (o worker já decide quais entram) e a resposta é `{ conexaoId, agendada: true }`. A conexão é procurada na transação do condomínio (RLS); a de outro condomínio responde como inexistente. Um pedido com job pendente não cria outro.

## D54. `iaLerDocumento` continua em 501 (pendências, 02/12/2026)
- Ler nota ou boleto exige mandar a imagem ou o PDF ao Fusai. O formato de arquivo do Fusai não foi confirmado na documentação, e dentro de uma imagem não há como ocultar CPF, conta e dados do pagador antes do envio (a máscara de `ocultarDados` só funciona em texto). Extrair o texto do PDF no servidor pediria uma dependência nova só para isso.
- Fica em 501 até haver formato confirmado e uma extração local de texto que permita aplicar a máscara. Nenhum SaaS de OCR é aceito (CLAUDE.md).

## D55. Anexos, perfil e avisos (pendências, 02/12/2026)
- **Defesa de multa:** `multas.defesa_anexos` (migração 0003) guarda até 5 arquivos que o próprio morador enviou. A gestão baixa pela regra geral de arquivos.
- **Edital:** `AssembleiaResposta.anexos` e um verificador de arquivo: quem é da comunidade baixa o anexo de assembleia já convocada; rascunho continua só da gestão.
- **Perfil:** a mesma tela do morador em `/gestao/perfil` e `/portaria/perfil` (rota registrada pelo módulo do morador, sem mexer nas telas da portaria). A gestão vê também as categorias "Aprovações" e "Manutenção". Na mesma tela, quem tem 2FA gera novos códigos de recuperação (a API pede a senha de novo).
- **Retorno CNAB:** cada baixa avisa quem recebe a cobrança, com a mesma chave da baixa manual e da do worker.
- **Prestador:** o cadastro pelo convite exige marcar o aceite dos termos e grava `termos_aceitos_em`.
- **Painel /super:** tipos de e-mail e ações da auditoria aparecem com nome em português; código desconhecido vira texto legível.

## D56. Leitor de QR da portaria e splash do app (Onda 3, 02/12/2026)
- **App nativo:** `@capacitor/barcode-scanner` 3.1.5 (plugin oficial do Capacitor, mantido pela Ionic; a 3.1.7 e a 4.x já pedem o Capacitor 9). Abre o leitor do sistema em tela cheia, pede a permissão da câmera e devolve o texto; cancelar não valida nada. Por que não o BarcodeDetector no app: o WKWebView do iOS não o tem, e um único caminho nativo evita depender da câmera dentro do WebView. Custo: o Android sobe o `minSdkVersion` de 24 para 26 (Android 8.0, exigência do plugin) e ganha ML Kit e CameraX no AAB.
- **Navegador:** continua o `BarcodeDetector` (Chrome no Android e no Mac). Safari, Firefox e Chrome no Windows não o têm: lá vale o código digitado ou a lista de esperados. A digitação do código existe em todas as plataformas.
- **Web sem dependência nova:** como em `nativo/arquivos.ts`, `nativo/nativo.ts` chama os plugins por `window.Capacitor.Plugins` (o Capacitor injeta um método por plugin nativo, no Android e no iOS) e é carregado atrás de `EH_APP`. O `@kondify/web` não importa nada do Capacitor, e o `html5-qrcode` do plugin (só da versão web dele) não entra em bundle nenhum. Diferente do Fuse Aprova, que importa os plugins.
- **Splash:** `launchAutoHide: false` e `SplashScreen.hide()` no `main.tsx`, depois do primeiro render e só no app (como o `iniciarApp` do Fuse Aprova).
- **Permissões:** Android `CAMERA` com `android.hardware.camera` não obrigatório (instala em aparelho sem câmera); a galeria usa o seletor do sistema, sem permissão de armazenamento. iOS `NSCameraUsageDescription` e `NSPhotoLibraryUsageDescription` (o seletor de arquivo do WebView oferece "Tirar foto", que fecha o app sem o texto), e "Fotos ou vídeos" no `PrivacyInfo.xcprivacy`.

## D57. Cota de uploads e limpeza dos arquivos soltos (auditoria, 02/12/2026)
- **Problema:** `POST /arquivos` aceitava 60 envios de até 15 MB por hora de qualquer membro, sem teto, e nada apagava upload nunca usado. Com a senha pública da demonstração (D51), qualquer pessoa enchia o disco da VPS compartilhada.
- **Cota, conferida antes de gravar no disco:** soma de `arquivos.tamanho` nas últimas 24 h da pessoa (300 MB) e total do condomínio (5 GB). Contas da demonstração (`demo.*@kondify.test`, D58): 20 MB em 24 h e 200 MB no condomínio. Um lock de transação por condomínio põe os envios em fila, para dois em paralelo não passarem juntos. A soma da pessoa é a do condomínio da requisição (a rota roda com RLS); quem está em vários condomínios tem a cota em cada um. Recusa: 413 `arquivo_grande` com a mensagem da cota.
- **Limpeza (`limpar-arquivos`, 05:00):** arquivo com mais de 24 h que nenhuma FK para `arquivos` e nenhuma coluna jsonb cita sai do banco e, depois do commit, do disco. As colunas vêm do catálogo do Postgres (toda FK e todo jsonb do schema `public`), para uma tabela nova não ficar de fora; o id em qualquer jsonb (anexos, fotos, `defesa_anexos`, payload de job, auditoria) basta para o arquivo ficar. A FK ainda segura o `DELETE` se algo escapar. Sem `ARQUIVOS_DIR`, o job não apaga nada e falha no log.

## D58. Limites da demonstração com senha pública (auditoria, 02/12/2026)
- **Problema:** com a senha pública (D51), o síndico demo mandava convites de morador e de cotação para e-mails reais, trocava a senha das contas compartilhadas e criava condomínios reais.
- **E-mail:** o worker descarta `email.enviar` e `notificacao.email` cujo job é de um condomínio da demonstração quando o destino não termina em `.test` (`bloqueadoNaDemo`). O condomínio é reconhecido pelo id fixo do gerador (`IDS_CONDOMINIOS_DEMO`, em `@kondify/db/seed`), e não pelo "(DEMO)" do nome ou pelo CNPJ, que o próprio síndico demo pode editar. Sem coluna nova.
- **Conta:** `ehContaDemo` = `demo.*@kondify.test`. O seed de desenvolvimento e os testes também usam `@kondify.test` (`carlos@kondify.test`...), por isso a regra olha o prefixo `demo.`; em produção, só o gerador da demonstração cria contas `@kondify.test` (o cadastro exige confirmar o e-mail, que nunca chega). Essas contas não trocam a senha, não excluem a conta (anonimizaria a conta de todos) e não criam condomínio: 403 com "Na conta de demonstração não é possível...". Não há rota de troca de e-mail. O 2FA continua liberado, porque a gestão é obrigada a tê-lo; o gerador o desliga de novo.

## D59. Documento de lançamento e anexo de edital (auditoria, 02/12/2026)
- **Problema:** `exigirArquivo` só conferia que o arquivo existia. Com o id de uma remessa CNAB, de um anexo de defesa de multa ou de uma procuração, a gestão o punha como documento de lançamento com `anexoPublico` ou como anexo do edital, e ele abria para os moradores.
- **Regra:** `lancamentoCriar` e o edital usam `exigirMeusArquivos` (só o que a própria pessoa enviou; no edital, também o que já estava anexado). `exigirMeusArquivos` nunca aceita uma remessa CNAB, nem enviada pela própria pessoa. `exigirArquivo` fica como está nas rotas do financeiro de outro módulo (cobranças, contas a pagar, conciliação), onde o arquivo não vira público.
- **Exportação ao contador:** o lançamento cujo documento é uma remessa entra sem o documento (nem no CSV nem no ZIP).

## D60. Ativar o 2FA pede a senha de novo (auditoria, 02/12/2026)
- **Problema:** `me2faIniciar` e `me2faConfirmar` só exigiam login. Quem pegasse uma sessão aberta (cookie, aparelho destravado) de uma conta sem 2FA ativava o próprio autenticador e trancava o dono fora.
- **Regra:** as duas rotas usam a guarda `loginReauth`, como desativar e gerar códigos novos. Sem 2FA ativo, `authReautenticar` pede só a senha. Na web, o cliente HTTP já abre o modal de reautenticação no 403 `reautenticar` e repete a chamada; o modal deixa de citar o código do app quando a conta ainda não tem 2FA. A reautenticação vale 10 minutos; se vencer entre o QR e o código, o modal aparece de novo.

## D61. `/me` na sessão parcial do 2FA (auditoria, 02/12/2026)
- **Problema:** com o 2FA ativo e só a senha conferida (`etapa: 'totp'`), `GET /api/me` devolvia e-mail, telefone, CPF mascarado e os condomínios: quem tinha a senha, mas não o celular, lia esses dados.
- **Regra:** nesse estado, `montarMe` devolve o mesmo formato com os campos vazios (`nome` e `email` em branco, `telefone` e `cpfMascarado` nulos, `membros` vazio, `papelPlataforma: 'usuario'`); só `id`, `totpAtivo: true` e `sessaoVerificada: false` valem. A web só usa esses dois para levar à tela do código (`sessaoParcial`), e o `Entrar` descarta o `/me` em cache ao concluir, então o completo é lido depois do código. Contrato sem mudança de formato.

## D62. Regras de atraso gravadas na cobrança e desconto com boleto (auditoria do financeiro, 02/12/2026)
- **Regras na emissão:** `cobrancas.multa_pontos_base`, `juros_mensal_pontos_base` e `desconto_pontualidade_pontos_base` (migração 0004, nulas e com CHECK de multa ≤ 2%). `emitirCobrancas` grava as da configuração do dia; a segunda via copia as da cobrança trocada; a parcela de acordo grava multa e juros do dia do acordo e desconto 0. Valor devido, segunda via, acordo (por cobrança original), inadimplência, tela do morador, régua e boleto usam `regrasDa(cobranca, configuração)`: a gravada ou, nas cobranças antigas (nulas), a configuração atual. Mudar a configuração não vale para trás.
- **Desconto de pontualidade e boleto (menor caminho correto):** nenhum adaptador leva o desconto ao banco. Com boleto (a cobrança tem nosso número, inclusive o simulado e o importado), o devido em dia é o valor do boleto, sem desconto: quem paga o boleto em dia nunca vira `valor_divergente`. Continua a recusa de registrar boleto quando a cobrança tem desconto (`motivoSemBoleto`, agora pelo desconto gravado nela), para o desconto prometido não sumir em silêncio. Levar o desconto ao banco fica para quando os adaptadores o suportarem.
- **Sem multa sobre multa no banco:** a cobrança com item `encargos` (segunda via) e a parcela de acordo quebrado vão ao banco (API e CNAB) com multa e juros zero (`encargosDoBoleto`). Se atrasar de novo, o Kondify calcula pela dívida original; pagar o boleto vencido pelo valor dele vira pendência para conferência.

## D63. Ajustes de regras da auditoria do financeiro (02/12/2026)
- **Quórum `personalizado`:** além do percentual sobre o total, exige mais "sim" que "não" (nas outras maiorias isso já decorre do quórum). **Pendente de validação jurídica, não implementado:** quórum de instalação e de segunda convocação.
- **Correção monetária:** `aplicarConfiguracoes` recusa `cobranca.correcaoMonetaria: true` com mensagem clara, e a opção saiu da tela, até existir o cadastro do índice. O schema continua aceitando o valor gravado, para não quebrar a leitura.
- **Fechamento do mês:** só fecha se não houver mês anterior conhecido (com linha em `competencias`, que `lancar` cria) ainda aberto. Fechar fora de ordem prendia o anterior, porque `lancar` recusa tudo até o último fechado.
- **Conta a pagar acima do limite:** exige o menor entre `aprovacoesNecessarias` e os conselheiros ativos (pessoas distintas); sem nenhum conselheiro, o envio é recusado com mensagem (o rascunho pode ser criado). A mesma trava existe em `servicos/cotacoes.ts`, que ficou de fora desta tarefa.
- **Régua:** passos contados do vencimento ORIGINAL (`baseDaDivida`) e valor de `valorDevido`, como a API. A segunda via não reinicia a régua.
- **Cancelar cobrança emitida:** reservas e multas voltam como no rascunho (`cobrancaId` nulo, multa `mantida`). Rateio e consumo voltam pela geração do mês seguinte: `gerarCompetencia` inclui os itens `rateio_extra` e `consumo_*` de cobrança emitida e cancelada que nenhuma outra cobrança não cancelada da unidade cobre (mesmo tipo e `referenciaId`). Para perdoar de vez, o síndico lança um desconto na cobrança avulsa.
- **Estorno de baixa de boleto real:** o boleto liquidado fica encerrado (sem provedor, número e conexão guardados, sem linha nem Pix) e a cobrança pede a segunda via; a segunda via de boleto encerrado sai mesmo na data atual.
- **Acordo quebrado** com o saldo todo pago vira `quitado`. **Nada consta** reaproveita a declaração da mesma unidade no mesmo dia. **Balancete:** a original `em_acordo` conta na inadimplência dos dias anteriores à data do acordo.
- **Contratos:** `conciliacaoListar` é paginada por cursor (`cursor`, `limite`, `proximoCursor`); `consumoListar` lista sempre um mês (sem `competencia`, o atual); `ResolverPendenciaEntrada` perdeu `criar_lancamento` (a tela nunca ofereceu; criar o lançamento e vincular cobre o caso).

## D64. Conector do super painel (11/12/2026)
- **O que é:** `/api/fuse-admin/v1` (`apps/api/src/http/fuseAdmin.ts`), para o painel que reúne os apps da empresa. Fica fora de `ROTAS`: a guarda é a assinatura HMAC-SHA256 com validade de 5 minutos, sem cookie (por isso também fora do CSRF). Sem `FUSE_ADMIN_KEY` (32+ caracteres) as rotas não existem.
- **Quem aparece:** só síndico, subsíndico e administrativo. Morador, porteiro, superadmin e conta de demonstração não aparecem nem podem ser alvo. Nunca CPF, hash ou token.
- **Ações:** bloquear, desbloquear e enviar o link de senha, as mesmas do `/super`, com auditoria `super.usuario_*` marcada `via: fuse-control`.
- **Painel completo (25/12/2026):** `/api/fuse-admin/v1/internal/super/*` são as mesmas rotas e handlers do `/super`, em nome do superadmin ativo mais antigo. O segundo fator e a reautenticação ficam por conta do super painel, que pede o código antes das ações críticas. `/internal/visita/:condominioId/*` é a visita de suporte: só leitura e só com o acesso vigente concedido pelo síndico, auditada como no site. O `/super` continua no ar.
