# Stage 1: Build Vite + TypeScript frontend
FROM node:22-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY index.html tsconfig.json vite.config.ts ./
COPY src ./src

RUN npm run build

# Stage 2: Lean production runtime
FROM node:22-alpine

RUN apk add --no-cache git

WORKDIR /app

ENV NODE_ENV=production \
    VPS_MODE=true \
    HOST=0.0.0.0 \
    PORT=3001 \
    DATA_DIR=/app/data \
    ALLOW_PUBLIC_REGISTRATION=false \
    WORKSPACES_ROOT=/data/workspaces

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY server ./server

RUN mkdir -p /data/workspaces /app/data

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3001/api/health >/dev/null 2>&1 || exit 1

CMD ["node", "server/index.mjs"]
