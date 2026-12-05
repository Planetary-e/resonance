FROM node:24.19.0-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends tcpdump python3 iproute2 ethtool iptables build-essential && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY . .
RUN npm ci --no-audit --no-fund && npm run build
RUN apt-get update && apt-get install -y --no-install-recommends git procps && rm -rf /var/lib/apt/lists/*
