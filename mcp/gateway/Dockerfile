# Build from the mcp/ directory, because the gateway compiles the Lazada, Shopee and SSM sources:
#   docker build -f gateway/Dockerfile -t whatwedo-mcp-gateway .
FROM node:22-slim AS build
WORKDIR /app/gateway
COPY gateway/package.json gateway/package-lock.json ./
RUN npm ci --no-fund --no-audit
COPY lazada/src /app/lazada/src
COPY shopee/src /app/shopee/src
COPY ssm/src /app/ssm/src
COPY gateway/tsconfig.json gateway/tsconfig.build.json ./
COPY gateway/src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
ENV NODE_ENV=production \
    MCP_GATEWAY_HOST=0.0.0.0 \
    MCP_GATEWAY_PORT=8787
WORKDIR /app
COPY --from=build /app/gateway/node_modules ./node_modules
COPY --from=build /app/gateway/dist ./dist
# Refreshed marketplace tokens are written here; mount a volume so they survive restarts.
RUN mkdir /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 8787
CMD ["node", "dist/gateway/src/index.js"]
