# syntax=docker/dockerfile:1
# Multi-arch (linux/amd64, linux/arm64): every base image below is multi-arch, so `docker build` on the host arch just works.

FROM node:22-bookworm-slim AS ui
RUN npm install -g pnpm@9
WORKDIR /src/ui
COPY ui/package.json ui/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY ui/ ./
RUN pnpm build

FROM rust:1-bookworm AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock build.rs ./
COPY src ./src
COPY --from=ui /src/ui/dist ./ui/dist
# cache mounts keep the registry and target dir between local builds; release profile already strips
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/target \
    cargo build --release --locked && cp target/release/rmshelf /usr/local/bin/rmshelf

FROM debian:bookworm-slim
# ca-certificates: S3 over TLS. curl: HEALTHCHECK and creating the first user with `docker exec` (register is loopback-only).
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 rmshelf \
    && useradd --uid 10001 --gid 10001 --home-dir /data --no-create-home --shell /usr/sbin/nologin rmshelf \
    && mkdir /data && chown rmshelf:rmshelf /data
COPY --from=build /usr/local/bin/rmshelf /usr/local/bin/rmshelf
USER rmshelf
ENV DATADIR=/data PORT=3000
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
    CMD curl -fsS "http://127.0.0.1:${PORT}/health" || exit 1
CMD ["rmshelf"]
