FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --include=dev --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
ENV LIBREOFFICE_BIN=/usr/bin/soffice
RUN apt-get update \
 && apt-get install -y --no-install-recommends libreoffice-calc fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY --from=build /app/dist ./dist
COPY server ./server
COPY AppsScript_Code.gs ./AppsScript_Code.gs
EXPOSE 8787
CMD ["npm", "start"]
