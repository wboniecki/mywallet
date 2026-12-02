# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# Biblioteki natywne/serwerowe instalowane w pełni (śledzenie plików Next.js pomija część zależności exceljs)
FROM node:22-bookworm-slim AS deps
WORKDIR /deps
COPY package.json /tmp/app-package.json
RUN npm init -y >/dev/null \
 && npm install --omit=dev $(node -p "const d=require('/tmp/app-package.json').dependencies;['better-sqlite3','exceljs'].map(n=>n+'@'+d[n]).join(' ')")

FROM node:22-bookworm-slim AS run
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    DATA_DIR=/data \
    BACKUP_DIR=/backups \
    TZ=Europe/Warsaw
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=deps /deps/node_modules ./node_modules
VOLUME ["/data", "/backups"]
EXPOSE 3000
CMD ["node", "server.js"]
