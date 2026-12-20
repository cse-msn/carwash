FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY migrations ./migrations
COPY src ./src
COPY scripts ./scripts
COPY tsconfig.json ./
EXPOSE 3000
USER node
CMD ["npm", "start"]
