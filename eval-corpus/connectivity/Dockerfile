FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8
RUN apt-get update && apt-get install -y --no-install-recommends iproute2 iptables coturn openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /lab
COPY manifests/ ./
RUN npm ci --ignore-scripts --no-audit --no-fund --workspace=@resonance/node --workspace=@resonance/relay --include-workspace-root
COPY source/ ./
CMD ["sleep", "infinity"]
