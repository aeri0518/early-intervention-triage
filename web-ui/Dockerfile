# syntax=docker/dockerfile:1
# Multi-stage Cloud Run build for First Milestones React UI (zero extra npm deps)
FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
ARG VITE_ADK_API_URL=""
ENV VITE_ADK_API_URL=${VITE_ADK_API_URL}
RUN npm run build

FROM node:22-alpine
WORKDIR /app
COPY --from=builder /app/dist ./dist
COPY server.mjs ./server.mjs

ENV PORT=8080
EXPOSE 8080
CMD ["node", "server.mjs"]
