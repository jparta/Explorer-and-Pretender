# The web server's image (D75). Built from the repository root, since the web server
# needs the shared package next to it: docker build -f apps/web/Dockerfile .
FROM oven/bun:1.4.4-alpine

WORKDIR /app

# Dependencies first, so this layer is rebuilt only when they change.
COPY package.json bun.lock ./
COPY packages/shared/package.json packages/shared/
COPY apps/web/package.json apps/web/
RUN bun install --frozen-lockfile --production --filter @exhibition/web

COPY packages/shared/src packages/shared/src
COPY apps/web apps/web

# The server and the page, built ahead (D88). The built server finds the page's files
# relative to its working directory. --public-path=./ makes the page ask for its script and
# styles relative to its own address, so they're found under /explorer-and-pretender/ (D133).
RUN bun build --target=bun --production --public-path=./ --outdir=apps/web/dist apps/web/server/main.ts
ENV NODE_ENV=production
WORKDIR /app/apps/web/dist
CMD ["bun", "main.js"]
