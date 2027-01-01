FROM node:26

WORKDIR /app

COPY api/package.json api/package-lock.json ./
RUN npm ci

COPY api/ ./
RUN npm run build

EXPOSE 3000

CMD ["node", "dist/index.js"]
