FROM node:22-bookworm-slim

# Chromium for Lighthouse, plus fonts so pages render like they do for users.
RUN apt-get update \
    && apt-get install -y --no-install-recommends chromium fonts-liberation fonts-noto-color-emoji ca-certificates \
    && rm -rf /var/lib/apt/lists/*

ENV CHROME_PATH=/usr/bin/chromium \
    NODE_ENV=production

WORKDIR /worker
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY worker.js extract.js tasks.js ipguard.js a11y.js a11y-checks.js a11y-behaviour.js a11y-input.js a11y-text.js a11y-flashes.js a11y-contrast.js heat-shot.js screen-reader.js self-scan.js calibrate.js calibrate-compare.js calibrate-report.js benchmark.js benchmark.json ./

USER node
CMD ["node", "worker.js"]
