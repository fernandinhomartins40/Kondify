# syntax=docker/dockerfile:1
# =============================================================================
# Kondify: imagem web = nginx sem root com o build estático da PWA
#
# Serve a PWA (apps/web/dist), encaminha /api/* para a api:3000 e entrega os arquivos
# protegidos por X-Accel-Redirect (/arquivos-protegidos/, só depois da autorização da API).
# O TLS fica no nginx do HOST da VPS, que faz proxy para 127.0.0.1:3800.
# Assets pré-comprimidos em gzip no build (gzip_static); ver DECISOES D13 sobre brotli.
#
# Build args (opcionais, NÃO são segredos: vão para o bundle público):
#   VITE_SUPORTE_WHATSAPP, VITE_SUPORTE_EMAIL
# =============================================================================

ARG NODE_IMAGE=node:24-bookworm-slim
ARG ALPINE_IMAGE=alpine:3.24

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm \
    COREPACK_HOME=/opt/corepack \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    TZ=America/Sao_Paulo \
    CI=1
ENV PATH=${PNPM_HOME}:${PATH}
RUN corepack enable && mkdir -p "${COREPACK_HOME}" "${PNPM_HOME}"
WORKDIR /app

FROM base AS prune
ARG APP_DIR=apps/web
RUN --mount=type=cache,id=npm,target=/root/.npm npm install -g turbo@2.5.8
COPY . .
RUN APP_NAME="$(node -p "require('./${APP_DIR}/package.json').name")" \
 && turbo prune "${APP_NAME}" --docker \
 && for f in .npmrc tsconfig.base.json vitest.shared.ts; do \
      if [ -f "$f" ]; then cp "$f" out/json/ && cp "$f" out/full/; fi; \
    done

FROM base AS build
ARG APP_DIR=apps/web
ARG VITE_SUPORTE_WHATSAPP=""
ARG VITE_SUPORTE_EMAIL=""
COPY --from=prune /app/out/json/ ./
COPY --from=prune /app/out/pnpm-lock.yaml ./pnpm-lock.yaml
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir /pnpm/store
COPY --from=prune /app/out/full/ ./
RUN APP_NAME="$(node -p "require('./${APP_DIR}/package.json').name")" \
 && VITE_SUPORTE_WHATSAPP="${VITE_SUPORTE_WHATSAPP}" VITE_SUPORTE_EMAIL="${VITE_SUPORTE_EMAIL}" \
    pnpm turbo run build --filter="${APP_NAME}..." \
 && test -f "${APP_DIR}/dist/index.html" \
 && test -f "${APP_DIR}/dist/sw.js" \
 && find "${APP_DIR}/dist" -type f \( -name '*.js' -o -name '*.css' -o -name '*.html' -o -name '*.svg' -o -name '*.json' -o -name '*.webmanifest' \) \
      -size +1k -exec gzip -k -9 -n {} + \
 && mkdir -p /out && cp -a "${APP_DIR}/dist/." /out/

FROM ${ALPINE_IMAGE} AS runtime
LABEL com.kondify.projeto="kondify" \
      org.opencontainers.image.title="kondify-web" \
      org.opencontainers.image.description="Kondify: PWA estática + proxy /api (nginx sem root)"
# nginx do Alpine: todo build pega as correções mais novas do sistema e do nginx (D38).
# O uid/gid 101 vem antes do pacote: o grupo 101 lê os uploads na VPS (X-Accel).
RUN addgroup -g 101 -S nginx \
 && adduser -S -D -H -u 101 -h /var/lib/nginx -s /sbin/nologin -G nginx -g nginx nginx \
 && apk upgrade --no-cache \
 && apk add --no-cache nginx tzdata \
 && test "$(id -u nginx):$(id -g nginx)" = 101:101 \
 && mkdir -p /etc/nginx/conf.d /etc/nginx/kondify
ENV TZ=America/Sao_Paulo
COPY infra/nginx/nginx.conf /etc/nginx/nginx.conf
COPY infra/nginx/kondify.conf /etc/nginx/conf.d/default.conf
COPY infra/nginx/seguranca.conf /etc/nginx/kondify/seguranca.conf
COPY --from=build --chown=root:root /out /usr/share/nginx/html
USER 101:101
RUN nginx -e /dev/stderr -t
EXPOSE 8080
# Termina as conexões abertas antes de sair.
STOPSIGNAL SIGQUIT
CMD ["nginx", "-e", "/dev/stderr", "-g", "daemon off;"]
