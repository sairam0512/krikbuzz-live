FROM node:22-slim AS builder
WORKDIR /app

COPY package.json ./
COPY client/package.json ./client/
RUN npm install && npm --prefix client install

COPY . .
RUN npm run build

FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

COPY package.json ./
RUN npm install --omit=dev

COPY server ./server
COPY --from=builder /app/client/dist ./client/dist

EXPOSE 3000
CMD ["node", "server/index.js"]
