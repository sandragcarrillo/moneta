# Moneta server: runner + API + MCP. The demo keeper realigns the testnet pools with a forge script, so Foundry ships too.
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends curl git ca-certificates && rm -rf /var/lib/apt/lists/*
ENV FOUNDRY_DIR=/root/.foundry
ENV PATH=/root/.foundry/bin:$PATH
RUN curl -sL https://foundry.paradigm.xyz | bash && foundryup --install v1.5.1

WORKDIR /app
COPY contracts ./contracts
RUN cd contracts && forge build --skip test

COPY agent/package.json agent/package-lock.json ./agent/
RUN cd agent && npm ci
COPY agent ./agent

WORKDIR /app/agent
# Mount a volume here: profiles, cycle history, the fleet and ENS resolvers live in it. agent/seed fills it on first boot.
ENV MONETA_STATE=/data
EXPOSE 8790
CMD ["npx", "tsx", "src/server.ts"]
