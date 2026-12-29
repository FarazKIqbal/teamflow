FROM node:22 AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci
FROM node:22 AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ARG NEXT_PUBLIC_API_URL=http://localhost:4000
ARG NEXT_PUBLIC_TEAMFLOW_MODE=selfhost
ARG TEAMFLOW_INTERNAL_API_URL
ENV NEXT_PUBLIC_TEAMFLOW_MODE=$NEXT_PUBLIC_TEAMFLOW_MODE
ENV TEAMFLOW_INTERNAL_API_URL=$TEAMFLOW_INTERNAL_API_URL
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
RUN npm run build
FROM node:22 AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/public ./public
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
EXPOSE 3000
CMD ["node", "server.js"]
