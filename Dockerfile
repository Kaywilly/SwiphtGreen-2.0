# Stage 1: Build & Install Dependencies
FROM node:20-alpine AS builder

WORKDIR /usr/src/app

# Copy package files
COPY package*.json ./

# Install production dependencies only
RUN npm ci --only=production

# Stage 2: Production Container
FROM node:20-alpine

WORKDIR /usr/src/app

# Copy production node_modules from builder stage
COPY --from=builder /usr/src/app/node_modules ./node_modules

# Copy the rest of the application files
COPY . .

# Set secure permissions for configuration directories
RUN mkdir -p config && chown -R node:node /usr/src/app

# Expose server port (Cloud Run defaults to 8080 or injects PORT env)
EXPOSE 8080

# Run container as a secure non-root user
USER node

ENV PORT=8080
ENV NODE_ENV=production

# Start Express server
CMD ["node", "server.js"]
