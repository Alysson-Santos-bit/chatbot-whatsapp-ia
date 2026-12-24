# Etapa 1: compila o TypeScript.
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
COPY scripts ./scripts
RUN npm run build && npm prune --omit=dev

# Etapa 2: imagem final, só com o necessário para rodar.
FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY prompts ./prompts
COPY config ./config
# O volume herda o dono desta pasta, então o usuário "node" consegue gravar.
RUN mkdir -p data && chown node:node data
USER node
EXPOSE 3000
CMD ["node", "--max-old-space-size=128", "dist/src/index.js"]
