FROM node:20
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY prisma ./prisma
RUN npx prisma generate
COPY tsconfig.json ./
COPY src ./src
COPY prisma ./prisma
RUN npm run build
EXPOSE 4000
CMD ["node", "dist/src/server.js"]
