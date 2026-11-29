# Prompt inicial para o Claude Code

Cole o texto abaixo no Claude Code, aberto na raiz do repositório novo (no VS Code), com `CLAUDE.md` e a pasta `docs/` já copiados para lá.

---

Você é o agente líder da implementação do **Kondify** (domínio `www.kondify.com.br`). Este repositório está vazio, exceto por `CLAUDE.md` e `docs/` (`PLANO-DE-NEGOCIO.md`, `PRD.md`, `PLANO-DE-IMPLEMENTACAO.md`).

**Antes de escrever qualquer código:**
1. Leia por inteiro `CLAUDE.md`, `docs/PRD.md` e `docs/PLANO-DE-IMPLEMENTACAO.md`. Leia `docs/PLANO-DE-NEGOCIO.md` para contexto.
2. Clone a referência em modo somente leitura na pasta irmã, se ainda não existir: `git clone https://github.com/fernandinhomartins40/fuseaprova ../fuseaprova`. Estude `CLAUDE.md`, `docs/PRD.md` §8, `docs/DECISOES.md`, `docs/DEPLOY.md`, `docs/APP-MOBILE.md`, `docs/pie/` (auditoria), `.github/`, `deploy/`, `infra/`, `apps/` e `packages/` de lá. Copie também `PROTOCOLO_UNIVERSAL_OTIMIZACAO_VPS.md` de `../vox-celular` ou `../dubena` (clone se precisar) para `docs/VPS.md`.
3. Instale e confira as skills de segurança do plano §9.3: rode `/plugin marketplace add trailofbits/skills`, leia o SKILL.md dos plugins `static-analysis`, `insecure-defaults`, `sharp-edges`, `differential-review`, `variant-analysis` e `entry-point-analyzer` e habilite-os. Se algum não existir mais com esse nome, registre a alternativa em `docs/DECISOES.md`.
4. Monte o plano de execução com a lista de tarefas por onda (plano §5) e me mostre em até 20 linhas. Depois siga **sem esperar minha aprovação**, a não ser que encontre uma decisão irreversível ou uma contradição real entre os documentos.

**Execução:**
- **Onda 0** você faz sozinho e em sequência: esqueleto copiado do Fuse Aprova já com a identidade Kondify, infra e CI copiados e adaptados (incluindo o job `seguranca`, limites de CPU/PIDs e o `postgres.env` separado), app mínimo com `/api/saude`, contratos Zod de todas as rotas do PRD §17, schema completo do PRD §16 com RLS e seed. Faça commit e garanta lint, tipos e testes verdes antes de abrir a Onda 1.
- **Ondas 1 a 3:** dispare subagentes em paralelo, cada um com as pastas de dono definidas no plano §5, de preferência em worktrees isolados. Dê a cada um: o trecho do PRD que ele implementa, os contratos que deve respeitar, as pastas que pode tocar e a definição de pronto (lint, tipos, testes, `/security-review` e `differential-review` no próprio diff). Você revisa e faz o merge de cada entrega.
- **Onda 4:** dispare agentes **novos**, que não escreveram o código, para a banca de auditoria (R1 segurança/LGPD com as skills da Trail of Bits, R3 arquitetura, R4 qualidade, R5 SRE/VPS) no formato de `../fuseaprova/docs/pie/`. Corrija os achados, peça validação a outro agente e só conclua com `docs/auditoria/VEREDITO_PRE_DEPLOY.md` sem ALTO nem CRÍTICO em aberto.

**Regras durante todo o trabalho:**
- Stack, estrutura, deploy e builds de Android/iOS **idênticos ao Fuse Aprova**; diferenças só onde o PRD ou o plano mandam.
- Mesma VPS do Fuse Aprova: copie `VPS_HOST`, `VPS_USUARIO`, `VPS_HOST_FINGERPRINT` e `.github/vps_known_hosts` de lá. Porta local `3700` (nunca 3500 nem 3600). Nada pode afetar os outros projetos da VPS.
- O deploy deve ficar **pronto para rodar**: eu só vou criar a secret `DEPLOY_SSH_KEY`, dar push, apontar o DNS de `kondify.com.br` e `www.kondify.com.br` para a VPS e preencher no `.env` da VPS as chaves que só eu tenho.
- Respeite o orçamento de recursos do plano §10.1 e registre as medições do §10.5 em `docs/VPS.md`.
- Registre toda decisão não coberta em `docs/DECISOES.md`. Mantenha `docs/ACEITE.md` com a evidência de cada critério do PRD §19.
- Não peça confirmação para coisas reversíveis. Pergunte só antes de algo irreversível ou que afete a VPS de outros projetos.

**Entrega final:** me diga em poucas linhas o que ficou pronto, o que depende de mim (secrets, `.env` da VPS, DNS, contas das lojas, credenciais dos bancos) e o link para `docs/DEPLOY.md` e `docs/ACEITE.md`.
