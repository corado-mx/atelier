# Dev image: Rust, Node, cargo-nextest, cargo-deny, and gitleaks, all pinned by digest/SHA-256.
FROM rust:1.100-bookworm@sha256:ee8a3230f0354f37138a93947f3e75893448215e160623e125340aa2da114b1d
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl git xz-utils postgresql-client python3 \
 && rm -rf /var/lib/apt/lists/*

ARG NODE_VERSION=24.21.0
ARG NODE_SHA256=fd8e59d5a511510f6a298afb548f18c7d2b1be404d8b4a27d94fbe49f56cb2d6
RUN set -eu; \
    archive="/tmp/node-v${NODE_VERSION}-linux-x64.tar.xz"; \
    curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-x64.tar.xz" -o "$archive"; \
    echo "${NODE_SHA256}  ${archive}" | sha256sum -c -; \
    tar -xJf "$archive" -C /usr/local --strip-components=1; \
    rm -f "$archive"; \
    node --version && npm --version

ARG NEXTEST_VERSION=0.9.154
ARG NEXTEST_SHA256=4168dffaa1d41dd9490c7027e4f59fe654d0a139cebcc96bf418d42c7c4b0e31
RUN set -eu; \
    archive="/tmp/cargo-nextest-${NEXTEST_VERSION}-x86_64-unknown-linux-gnu.tar.gz"; \
    curl -fsSL "https://github.com/nextest-rs/nextest/releases/download/cargo-nextest-${NEXTEST_VERSION}/cargo-nextest-${NEXTEST_VERSION}-x86_64-unknown-linux-gnu.tar.gz" -o "$archive"; \
    echo "${NEXTEST_SHA256}  ${archive}" | sha256sum -c -; \
    tar -xzf "$archive" -C /usr/local/cargo/bin cargo-nextest; \
    rm -f "$archive"; \
    cargo-nextest --version

ARG CARGO_DENY_VERSION=0.22.3
ARG CARGO_DENY_SHA256=f035cdae94653ba549241b4ef9e442b35649e9f7f5c1ee462381571763a9ff8c
RUN set -eu; \
    archive="/tmp/cargo-deny-${CARGO_DENY_VERSION}-x86_64-unknown-linux-musl.tar.gz"; \
    curl -fsSL "https://github.com/EmbarkStudios/cargo-deny/releases/download/${CARGO_DENY_VERSION}/cargo-deny-${CARGO_DENY_VERSION}-x86_64-unknown-linux-musl.tar.gz" -o "$archive"; \
    echo "${CARGO_DENY_SHA256}  ${archive}" | sha256sum -c -; \
    tar -xzf "$archive" --strip-components=1 -C /usr/local/cargo/bin "cargo-deny-${CARGO_DENY_VERSION}-x86_64-unknown-linux-musl/cargo-deny"; \
    rm -f "$archive"; \
    cargo-deny --version

ARG GITLEAKS_VERSION=v8.30.1
ARG GITLEAKS_SHA256=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb
RUN set -eu; \
    ver="${GITLEAKS_VERSION#v}"; \
    archive="/tmp/gitleaks_${ver}_linux_x64.tar.gz"; \
    curl -fsSL "https://github.com/gitleaks/gitleaks/releases/download/${GITLEAKS_VERSION}/gitleaks_${ver}_linux_x64.tar.gz" -o "$archive"; \
    echo "${GITLEAKS_SHA256}  ${archive}" | sha256sum -c -; \
    tar -xzf "$archive" -C /usr/local/bin gitleaks; \
    rm -f "$archive"; \
    gitleaks version

RUN rustup component add clippy rustfmt \
 && mkdir -p /cache/home /cache/cargo/registry /cache/target /cache/npm \
 && chmod 1777 /cache /cache/home /cache/cargo /cache/cargo/registry /cache/target /cache/npm

WORKDIR /work
