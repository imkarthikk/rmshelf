PORT ?= 3100
DATADIR ?= /tmp/rmshelf-dev
# strip + LTO on top of the Cargo.toml release profile
RELEASE_ENV = CARGO_PROFILE_RELEASE_LTO=true CARGO_PROFILE_RELEASE_STRIP=true
MUSL = x86_64-unknown-linux-musl aarch64-unknown-linux-musl

.PHONY: ui build run release musl $(MUSL)

ui:
	cd ui && pnpm install --frozen-lockfile && pnpm build

build: ui
	cargo build

run: ui
	mkdir -p $(DATADIR)
	PORT=$(PORT) DATADIR=$(DATADIR) cargo run

release: ui
	$(RELEASE_ENV) cargo build --release

# needs cargo-zigbuild (pip install cargo-zigbuild) and `rustup target add <target>`
musl: ui $(MUSL)
$(MUSL):
	$(RELEASE_ENV) cargo zigbuild --release --target $@
