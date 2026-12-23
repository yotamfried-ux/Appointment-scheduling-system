# The production image, built once per release by .github/workflows/deploy.yml. Adapted from OR-system's Dockerfile.
# It is NOT in the repository root on purpose: `gcloud run deploy --source` (cloudbuild.yaml, the emergency path) would pick it up there and lose the public build values.
#   docker build -f docker/Dockerfile --build-arg NEXT_PUBLIC_SITE_URL=... .
FROM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# Public by design: these end up in every visitor's browser. No secret may ever be a build argument.
ARG NEXT_PUBLIC_SITE_URL
ARG NEXT_PUBLIC_FIREBASE_API_KEY
ARG NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN
ARG NEXT_PUBLIC_FIREBASE_TENANT_ID_TORI
ARG NEXT_PUBLIC_LEGAL_CONTACT
ARG NEXT_PUBLIC_A11Y_CONTACT
RUN for v in NEXT_PUBLIC_SITE_URL NEXT_PUBLIC_FIREBASE_API_KEY NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN NEXT_PUBLIC_FIREBASE_TENANT_ID_TORI; do \
      eval "[ -n \"\${$v}\" ]" || { echo "missing build argument $v" >&2; exit 1; }; done \
 && npm run build && npm prune --omit=dev && rm -rf .next/cache

FROM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=8080 HOSTNAME=0.0.0.0
COPY --from=builder --chown=node:node /app/package.json /app/next.config.ts ./
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/.next ./.next
COPY --from=builder --chown=node:node /app/public ./public
COPY --from=builder --chown=node:node /app/i18n ./i18n
COPY --from=builder --chown=node:node /app/messages ./messages
USER node
EXPOSE 8080
CMD ["./node_modules/.bin/next", "start", "-p", "8080", "-H", "0.0.0.0"]
