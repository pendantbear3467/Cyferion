# Central container for Cyferion web + API + chat-room
FROM node:22-alpine

RUN apk add --no-cache python3 py3-websockets supervisor

WORKDIR /app

# Install API dependencies first for better caching
COPY projects/cyferion/api/package.json projects/cyferion/api/package-lock.json /app/projects/cyferion/api/
RUN cd /app/projects/cyferion/api && npm ci --omit=dev

# Copy app sources
COPY projects/cyferion/api /app/projects/cyferion/api
COPY projects/cyferion/web /app/projects/cyferion/web
COPY internal/public/chat-room /app/internal/public/chat-room

# Supervisor config
COPY infrastructure/docker/supervisord.conf /etc/supervisord.conf

ENV NODE_ENV=production
ENV PORT=5050

EXPOSE 5500 5050 6789

CMD ["supervisord", "-c", "/etc/supervisord.conf"]
