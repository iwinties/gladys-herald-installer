# Gladys runs this image with a read-only root filesystem, a non-root user, no
# capability, 256 MB of memory, and /data as the only place to write.

# The two installers of the Herald project, as they are released.
FROM ghcr.io/iwinties/herald-tizen-installer:0.1.4 AS samsung
FROM ghcr.io/iwinties/herald-webos-installer:0.1.10 AS lg

FROM node:24-alpine AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# The Samsung installer needs .NET, the LG one needs Node.js and OpenSSH.
FROM mcr.microsoft.com/dotnet/runtime:8.0-alpine
RUN apk add --no-cache dumb-init nodejs openssh-client-default openssh-keygen
COPY --from=samsung /app /opt/samsung
COPY --from=lg /app /opt/lg
WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY --chmod=a+rX package.json index.js gladys-assistant-integration.json ./
COPY --chmod=a+rX src ./src

# OpenSSH only runs for a user that exists. A new volume takes the owner of /data.
ENV NODE_ENV=production
RUN adduser -D -H -h /data -u 1000 herald && mkdir -p /data && chown herald:herald /data
VOLUME ["/data"]
USER herald

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "index.js"]
