FROM node:22-alpine
WORKDIR /app

COPY package.json ./
COPY client/package.json ./client/
RUN npm install && npm --prefix client install

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=4173
EXPOSE 4173

VOLUME ["/app/data"]
CMD ["node", "--no-warnings", "dist/server/index.js"]
