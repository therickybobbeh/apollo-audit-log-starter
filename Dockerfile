# Base image ships Node 20 + Chromium + all OS deps. Keep this tag in lockstep
# with the resolved `playwright` version in pnpm-lock.yaml (1.61.1 here).
ARG PLAYWRIGHT_VERSION=v1.61.1-jammy

FROM mcr.microsoft.com/playwright:${PLAYWRIGHT_VERSION} AS build
WORKDIR /app
RUN corepack enable
# Lockfile is required for reproducible installs — run `pnpm install` locally
# and commit pnpm-lock.yaml before building.
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY tsconfig.json ./
COPY src ./src
RUN pnpm build

FROM mcr.microsoft.com/playwright:${PLAYWRIGHT_VERSION} AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN corepack enable
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --prod
COPY --from=build /app/dist ./dist

# Run as the non-root user provided by the Playwright image.
USER pwuser

ENTRYPOINT ["node", "dist/cli.js"]
