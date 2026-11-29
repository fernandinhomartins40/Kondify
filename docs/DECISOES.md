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
