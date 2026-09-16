FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --include=dev
COPY . .
RUN npm run build

FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    LIBREOFFICE_PATH=/usr/bin/libreoffice
RUN apt-get update \
 && apt-get install -y --no-install-recommends libreoffice-calc libreoffice-core fonts-dejavu fonts-liberation \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY --from=build /app/server ./server
COPY --from=build /app/public ./public
COPY --from=build /app/src ./src
EXPOSE 10000
CMD ["npm","start"]
