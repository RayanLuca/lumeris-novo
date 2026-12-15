FROM node:22-alpine AS front
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --include=dev
COPY index.html vite.config.js ./
COPY public ./public
COPY src ./src
RUN mkdir -p /app/backend/src/main/resources/static && npm run build && cp -r dist/* /app/backend/src/main/resources/static/

FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /app/backend
COPY backend/pom.xml ./
COPY backend/src ./src
COPY --from=front /app/backend/src/main/resources/static ./src/main/resources/static
RUN mvn -q -DskipTests package

FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /app/backend/target/*.jar app.jar
ENV LUMERIS_PORTA=10000 JAVA_TOOL_OPTIONS="-Xmx384m"
EXPOSE 10000
CMD ["java", "-jar", "app.jar"]
