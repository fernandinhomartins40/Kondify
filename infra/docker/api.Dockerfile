# syntax=docker/dockerfile:1
# =============================================================================
# Kondify: imagem da API (Fastify), também usada pelo serviço `migrate`
# (migrações Drizzle com o usuário dono das tabelas).
#
# Contexto de build: raiz do repositório (deploy/docker-compose.yml e o workflow
# .github/workflows/deploy.yml, que publica no GHCR por digest).
# Ignore específico deste Dockerfile: infra/docker/api.Dockerfile.dockerignore
#
# Estágios (igual ao Fuse Aprova, com a melhoria R5-14 do plano §10.2):
#   base    -> Node + corepack (pnpm na versão do campo packageManager)
#   prune   -> `turbo prune` com a api e as dependências dela
#   build   -> pnpm install (lockfile congelado) + turbo build + `pnpm deploy --prod`
#   runtime -> só node + dist + node_modules de PRODUÇÃO (sem devDependencies, sem pnpm)
# =============================================================================

ARG NODE_IMAGE=node:24-bookworm-slim

# -----------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm \
    COREPACK_HOME=/opt/corepack \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    TZ=America/Sao_Paulo \
    CI=1
ENV PATH=${PNPM_HOME}:${PATH}
RUN corepack enable && mkdir -p "${COREPACK_HOME}" "${PNPM_HOME}"
WORKDIR /app

# -----------------------------------------------------------------------------
FROM base AS prune
ARG APP_DIR=apps/api
RUN --mount=type=cache,id=npm,target=/root/.npm npm install -g turbo@2.5.8
COPY . .
RUN APP_NAME="$(node -p "require('./${APP_DIR}/package.json').name")" \
 && turbo prune "${APP_NAME}" --docker \
 && for f in .npmrc tsconfig.base.json vitest.shared.ts; do \
      if [ -f "$f" ]; then cp "$f" out/json/ && cp "$f" out/full/; fi; \
    done

# -----------------------------------------------------------------------------
FROM base AS build
ARG APP_DIR=apps/api
COPY --from=prune /app/out/json/ ./
COPY --from=prune /app/out/pnpm-lock.yaml ./pnpm-lock.yaml
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir /pnpm/store
COPY --from=prune /app/out/full/ ./
RUN APP_NAME="$(node -p "require('./${APP_DIR}/package.json').name")" \
 && pnpm turbo run build --filter="${APP_NAME}..." \
 && test -f "${APP_DIR}/dist/index.js"
# Runtime enxuto: só dependências de produção, com os pacotes do workspace já compilados.
# O PGlite (Postgres em WebAssembly) é só de dev/teste e carregado sob demanda (D13); o pnpm
# o puxa como peer opcional do drizzle-orm, então sai da imagem aqui.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    APP_NAME="$(node -p "require('./${APP_DIR}/package.json').name")" \
 && pnpm --filter "${APP_NAME}" deploy --prod --legacy --store-dir /pnpm/store /out \
 && rm -rf /out/node_modules/.pnpm/@electric-sql+pglite@* \
 && test -f /out/dist/index.js \
 && test -f /out/node_modules/@kondify/db/dist/cli/migrar.js \
 && test -d /out/node_modules/@kondify/db/drizzle

# -----------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
LABEL com.kondify.projeto="kondify" \
      org.opencontainers.image.title="kondify-api" \
      org.opencontainers.image.description="Kondify: API Fastify e migrações Drizzle"
# Correções de segurança do sistema e sem npm, corepack e yarn: o runtime só usa o node (D37).
RUN apt-get update \
 && apt-get upgrade -y --no-install-recommends \
 && apt-get install -y --no-install-recommends ca-certificates tzdata \
 && rm -rf /var/lib/apt/lists/* \
 && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
      /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-* \
 && mkdir -p /srv/app/arquivos \
 && chown -R node:node /srv/app

ENV NODE_ENV=production \
    TZ=America/Sao_Paulo \
    HOST=0.0.0.0 \
    PORT=3000 \
    ARQUIVOS_DIR=/srv/app/arquivos

COPY --from=build --chown=root:root /out /app
USER node
WORKDIR /app
EXPOSE 3000
# Versão em produção (o workflow passa o SHA do commit). No fim para não invalidar o cache.
ARG APP_VERSION=desenvolvimento
ENV APP_VERSION=${APP_VERSION}
CMD ["node", "dist/index.js"]
