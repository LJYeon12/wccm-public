# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS node
WORKDIR /app

FROM node AS server
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY be/package.json be/
COPY fe/package.json fe/
COPY desktop/package.json desktop/
# tsx runs the server. Prisma CLI runs migrations as a separate deploy step.
RUN --mount=type=cache,target=/root/.npm \
    npm ci --workspace be --workspace shared --no-audit --no-fund
COPY be/prisma.config.ts be/
COPY be/prisma/ be/prisma/
COPY be/src/ be/src/
COPY shared/src/ shared/src/
COPY tsconfig.base.json ./
RUN npm run prisma:generate --workspace be

FROM mcr.microsoft.com/dotnet/sdk:8.0-bookworm-slim AS frontend
COPY --from=node /usr/local/ /usr/local/
WORKDIR /app
ENV TEMP=/tmp POWERSHELL_TELEMETRY_OPTOUT=1
COPY package.json package-lock.json tsconfig.base.json ./
COPY shared/package.json shared/
COPY be/package.json be/
COPY fe/package.json fe/
COPY desktop/package.json desktop/
RUN --mount=type=cache,target=/root/.npm \
    npm ci --workspace fe --workspace shared --include-workspace-root --no-audit --no-fund
COPY shared/src/ shared/src/
COPY fe/index.html fe/tsconfig.json fe/vite.config.ts fe/
COPY fe/public/ fe/public/
COPY fe/reset/ fe/reset/
COPY fe/scripts/build-editor.ps1 fe/scripts/
COPY fe/src/ fe/src/
# Studio uses the app's /fonts. Keep the unused upstream link from pointing
# outside the sparse checkout and discard the placeholder before packaging.
RUN --mount=type=cache,target=/root/.npm \
    GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.symlinks GIT_CONFIG_VALUE_0=false \
    pwsh -NoProfile -File fe/scripts/build-editor.ps1 \
    && pwsh -NoProfile -Command '$link = "fe/public/editor/fonts"; if ((Get-Content -LiteralPath $link -Raw).Trim() -ne "../../assets/fonts") { throw "Unexpected Studio font link." }; Remove-Item -LiteralPath $link'
RUN npm run build --workspace fe -- --manifest
COPY infra/deploy/prepare-web.ps1 /tmp/prepare-web.ps1
RUN pwsh -NoProfile -File /tmp/prepare-web.ps1

FROM node AS app
ENV NODE_ENV=production \
    PLAYWRIGHT_BROWSERS_PATH=/opt/playwright \
    PDF_FONT_DIR=/app/web/site/fonts
RUN --mount=type=bind,from=server,source=/app/node_modules/playwright-core,target=/tmp/playwright-core \
    apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl \
    && node /tmp/playwright-core/cli.js install --with-deps --only-shell chromium \
    && rm -rf /var/lib/apt/lists/*
COPY --from=server /app/ /app/
COPY --from=frontend /app/web/ /app/web/
RUN groupadd --gid 10001 wccm \
    && useradd --uid 10001 --gid 10001 --create-home wccm
USER 10001:10001
WORKDIR /app/be
CMD ["node", "--import", "tsx", "src/server.ts"]
