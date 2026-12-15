# Build from the repository root:
#   docker build -f indexer/Dockerfile -t liberswap-indexer .
# The runtime reads deployments/qms-testnet.json copied into the image.

FROM rust:1-slim-bookworm AS build
# rustls/aws-lc-sys and bundled SQLite need a C/C++ toolchain, CMake, make, and Perl.
RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential cmake make perl \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY indexer/Cargo.toml indexer/Cargo.lock ./indexer/
COPY indexer/src ./indexer/src
RUN cd indexer && cargo build --release --locked

FROM debian:bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates libgcc-s1 \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/indexer/target/release/indexer /usr/local/bin/indexer
COPY deployments/qms-testnet.json /app/deployments/qms-testnet.json
ENV DEPLOYMENTS_PATH=/app/deployments/qms-testnet.json \
    DATABASE_PATH=/data/indexer.db \
    PORT=8080 \
    CORS_ORIGIN=*
EXPOSE 8080
VOLUME ["/data"]
CMD ["indexer"]
