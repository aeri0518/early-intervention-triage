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

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 8080
CMD ["nginx", "-g", "daemon off;"]
