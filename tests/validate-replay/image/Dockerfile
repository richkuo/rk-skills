FROM debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e

ARG TARGETARCH
ARG CLAUDE_CODE_VERSION=2.1.334
ARG CLAUDE_CODE_SHA256_AMD64=38f89b5acce0c658cd0145adb53b27bcd26fa046f068d858f2df98c9f0467b05
ARG CLAUDE_CODE_SHA256_ARM64=a15c00ae43f61525d9820ba3b7c723093228dcb5ed26c1285ca9760f7c95adf9

RUN apt-get update \
 && apt-get install -y --no-install-recommends bash ca-certificates curl git jq socat \
 && rm -rf /var/lib/apt/lists/*

RUN set -eu; \
    case "$TARGETARCH" in \
      amd64) platform=linux-x64; sum="$CLAUDE_CODE_SHA256_AMD64" ;; \
      arm64) platform=linux-arm64; sum="$CLAUDE_CODE_SHA256_ARM64" ;; \
      *) echo "unsupported architecture $TARGETARCH" >&2; exit 1 ;; \
    esac; \
    curl -fsSL -o /usr/local/bin/claude "https://downloads.claude.ai/claude-code-releases/$CLAUDE_CODE_VERSION/$platform/claude"; \
    echo "$sum  /usr/local/bin/claude" | sha256sum -c -; \
    chmod 755 /usr/local/bin/claude

RUN groupadd --gid 10001 replay \
 && useradd --uid 10001 --gid 10001 --no-create-home --home-dir /home/replay --shell /usr/sbin/nologin replay \
 && mkdir -p /work/fixture /opt/rk /opt/rk-run /run/rk

COPY --chmod=755 entry.sh /usr/local/bin/rk-replay-entry
COPY --chmod=755 gh /usr/local/bin/gh
COPY --chmod=644 gitconfig /etc/rk-replay/gitconfig

ENV PATH=/usr/local/bin:/usr/bin:/bin \
    HOME=/home/replay \
    TMPDIR=/tmp \
    GIT_CONFIG_NOSYSTEM=1 \
    GIT_CONFIG_GLOBAL=/etc/rk-replay/gitconfig \
    GIT_OPTIONAL_LOCKS=0 \
    GIT_TERMINAL_PROMPT=0 \
    DISABLE_AUTOUPDATER=1 \
    DISABLE_TELEMETRY=1 \
    DISABLE_ERROR_REPORTING=1 \
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1

USER 10001:10001
WORKDIR /work/fixture
ENTRYPOINT ["/usr/local/bin/rk-replay-entry"]
