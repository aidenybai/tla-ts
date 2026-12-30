FROM node:26.15.1-bookworm

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl git python3 unzip z3 \
  && rm -rf /var/lib/apt/lists/*

RUN curl -fsSL https://bun.sh/install | bash
ENV PATH="/root/.bun/bin:${PATH}"

RUN arch="$(uname -m)"; \
    if [ "$arch" = "x86_64" ]; then \
      curl -fsSL -o /tmp/tlaps-inst.bin https://github.com/tlaplus/tlapm/releases/download/v1.4.5/tlaps-1.4.5-x86_64-linux-gnu-inst.bin \
      && chmod +x /tmp/tlaps-inst.bin \
      && /tmp/tlaps-inst.bin -d /opt/tlaps \
      && rm /tmp/tlaps-inst.bin; \
    fi
ENV PATH="/opt/tlaps/lib/tlaps/bin:/opt/tlaps/bin:${PATH}"

RUN npm install -g pnpm@10.12.1

WORKDIR /artifact
COPY . /artifact

RUN pnpm install --frozen-lockfile \
  && pnpm --filter tla build

ENV PATH="/artifact/packages/paper/artifact:${PATH}"
WORKDIR /artifact
CMD ["packages/paper/artifact/run-smoke.sh"]
