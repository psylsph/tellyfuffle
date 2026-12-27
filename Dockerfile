# Big-screen party games. See README "Run it in Docker".
FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=6100 \
    DATA_DIR=/data \
    NO_OPEN=1 \
    AI_BASE_URL=http://localhost:8080 \
    MODEL_DIR=/data/models

WORKDIR /app

# Production dependencies only.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY server.js healthcheck.js ./
COPY hub ./hub
COPY games ./games
COPY public ./public
# For fetching the built-in model onto the /data volume: see README.
COPY scripts ./scripts

# Settings, used questions and snapshots live on the /data volume, owned by the non-root user.
RUN mkdir -p /data && chown node:node /data
VOLUME /data
USER node

EXPOSE 6100
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD ["node", "healthcheck.js"]

# node runs as PID 1 and handles SIGTERM itself: it closes streams and stops AI requests, then exits.
STOPSIGNAL SIGTERM
CMD ["node", "server.js"]
