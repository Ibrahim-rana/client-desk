FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
ENV NODE_ENV=production UPLOAD_DIR=/data/uploads WEB_DIR=/app/web/dist
WORKDIR /app/server
COPY --from=build /app/node_modules /app/node_modules
COPY --from=build /app/server/package.json ./
COPY --from=build /app/server/dist dist
COPY --from=build /app/web/dist /app/web/dist
RUN mkdir -p /data/uploads && chown -R node /data
USER node
EXPOSE 4000
CMD ["node", "dist/index.js"]
