# Game server + phone client for Railway. The Electron host app is not built here.
FROM node:22-slim AS build
RUN npm i -g pnpm@9.15.9
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/phone/package.json apps/phone/
RUN pnpm install --frozen-lockfile --filter @zinger/server... --filter @zinger/phone...
COPY packages/shared packages/shared
COPY apps/server apps/server
COPY apps/phone apps/phone
RUN pnpm --filter @zinger/phone build && pnpm --filter @zinger/server build \
 && pnpm --filter @zinger/server deploy --prod /out

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app/apps/server
COPY --from=build /out ./
COPY --from=build /app/apps/server/dist ./dist
COPY --from=build /app/apps/phone/dist /app/apps/phone/dist
ENV PHONE_DIST=/app/apps/phone/dist
CMD ["node", "dist/index.js"]
