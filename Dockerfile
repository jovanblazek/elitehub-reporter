FROM rust:1-alpine AS build
RUN apk add --no-cache musl-dev
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY src src
RUN cargo build --release --locked

FROM alpine:3
COPY --from=build /app/target/release/ed-reporter /usr/local/bin/
ENV DATABASE_PATH=/data/reporter.db
VOLUME /data
CMD ["ed-reporter"]
