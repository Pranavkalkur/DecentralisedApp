# --- STAGE 1: Build & Compile ---
FROM node:20-alpine AS builder

WORKDIR /usr/src/app

# Copy configuration and schema files
COPY package*.json tsconfig.json ./
COPY prisma ./prisma/

# Install all build dependencies
RUN npm ci

# Generate Prisma Client
RUN npx prisma generate

# Copy source directories for compilation
COPY apps ./apps/
COPY packages ./packages/
COPY services ./services/

# Compile all TypeScript code
RUN npm run build

# --- STAGE 2: Production Runtime ---
FROM node:20-alpine AS runner

WORKDIR /usr/src/app

ENV NODE_ENV=production

COPY package*.json ./
COPY prisma ./prisma/

# Install only production dependencies
RUN npm ci --only=production && npm cache clean --force

# Copy compiled resources and generated Prisma Client
COPY --from=builder /usr/src/app/dist ./dist
COPY --from=builder /usr/src/app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /usr/src/app/node_modules/@prisma/client ./node_modules/@prisma/client

# Expose HTTP port
EXPOSE 3000

CMD ["node", "dist/apps/gateway-rest/src/server.js"]
