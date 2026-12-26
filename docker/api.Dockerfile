FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY backend ./backend
COPY tsconfig*.json ./
RUN npm run backend:build
RUN mkdir -p backend/dist/src/db/migrations && cp backend/src/db/migrations/*.sql backend/dist/src/db/migrations/

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/backend/dist ./backend/dist
EXPOSE 3001
USER node
CMD ["node", "backend/dist/src/server.js"]
