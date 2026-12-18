# Secret Agent Santa web server. Build: docker build -t secret-agent-santa . (not run here; see docs/hosting.md)
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0
WORKDIR /app
RUN groupadd -r santa && useradd -r -g santa -d /app santa
COPY --from=build --chown=santa:santa /app/build ./build
COPY --from=build --chown=santa:santa /app/node_modules ./node_modules
COPY --from=build --chown=santa:santa /app/package.json ./package.json
COPY --from=build --chown=santa:santa /app/db ./db
COPY --from=build --chown=santa:santa /app/integrations/hosted-agent ./integrations/hosted-agent
USER santa
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:3000/api/v1/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "build"]
