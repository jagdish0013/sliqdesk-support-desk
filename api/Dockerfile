FROM node:26

WORKDIR /app

COPY api/package.json api/package-lock.json ./
RUN npm ci

COPY api/ ./
RUN npm run build

EXPOSE 3000

CMD ["sh", "-c", "npx prisma migrate deploy && node dist/seed.js && exec node dist/index.js"]
