FROM node:20-slim

# Install system dependencies: ffmpeg, yt-dlp, python3 (needed by yt-dlp)
RUN apt-get update && \
    apt-get install -y --no-install-recommends \
      ffmpeg \
      python3 \
      curl \
      ca-certificates && \
    curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp && \
    chmod a+rx /usr/local/bin/yt-dlp && \
    apt-get clean && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy package files and install (skip youtube-dl-exec postinstall since we use system yt-dlp)
COPY package*.json ./
ENV YOUTUBE_DL_SKIP_DOWNLOAD=1
ENV YOUTUBE_DL_SKIP_PYTHON_CHECK=1
RUN npm ci --omit=dev

# Copy app source
COPY server/ ./server/
COPY public/ ./public/

# Create downloads directory
RUN mkdir -p /app/server/downloads

EXPOSE 4000

CMD ["node", "server/server.js"]
