# Base image ships Node 20 + Chromium + all OS deps. Keep this tag in lockstep
# with the resolved `playwright` version in package-lock.json (1.61.1 here).
ARG PLAYWRIGHT_VERSION=v1.61.1-jammy

FROM mcr.microsoft.com/playwright:${PLAYWRIGHT_VERSION} AS build
WORKDIR /app
RUN corepack enable
# Lockfile is required for reproducible installs — run `npm install` locally
# and commit package-lock.json before building.
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM mcr.microsoft.com/playwright:${PLAYWRIGHT_VERSION} AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN corepack enable
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist

# Run as the non-root user provided by the Playwright image.
USER pwuser

ENTRYPOINT ["node", "dist/cli.js"]
