# Nova Hub: web app + server in one small image.
# Build:  docker build -t nova-hub .
# Run:    docker run -p 3000:3000 -v nova-data:/data --env-file .env nova-hub
# (UNTESTED: written without Docker on hand. See README, "Moving to a real host".)

# ---- Stage 1: build the web app -----------------------------------------------------------------------------------
FROM node:22-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY index.html tsconfig.json vite.config.ts ./
COPY public ./public
COPY src ./src
RUN npm run build

# ---- Stage 2: the server that also serves the built web app ---------------------------------------------------------
FROM node:22-alpine
WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/data

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# The server imports a few shared helpers from src/ (types, schedule and calendar logic).
COPY tsconfig.json ./
COPY server ./server
COPY src ./src
COPY --from=build /app/dist ./dist

# /data holds the Google login, settings and backups. The volume keeps them when the container is replaced.
RUN mkdir -p /data && chown -R node:node /data /app
VOLUME /data

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"

# Node runs the TypeScript directly through tsx; there is no wrapper process, so SIGTERM from "docker stop" reaches the server.
CMD ["node", "--import", "tsx", "server/index.ts"]
