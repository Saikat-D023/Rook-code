# Sandbox image for rook's tools (read/write/edit/bash) under ROOK_SANDBOX=docker or podman.
# Build: bunx sandcastle docker build-image   (image name defaults to one derived from this repo's folder)
FROM node:22-bookworm

RUN apt-get update && apt-get install -y \
  git \
  curl \
  jq \
  unzip \
  && rm -rf /var/lib/apt/lists/*

# Build-args for UID/GID alignment: sandcastle docker build-image defaults these to the host user's
# UID/GID so bind-mounted worktree files and files created in the container share an owner.
ARG AGENT_UID=1000
ARG AGENT_GID=1000
RUN groupmod -o -g $AGENT_GID node && usermod -o -u $AGENT_UID -g $AGENT_GID -d /home/agent -m -l agent node
USER ${AGENT_UID}:${AGENT_GID}

RUN curl -fsSL https://bun.sh/install | bash -s "bun-v1.2.18"
ENV PATH="/home/agent/.bun/bin:$PATH"

WORKDIR /home/agent
# Sandcastle bind-mounts the session's git worktree and sets the working directory at container start.
ENTRYPOINT ["sleep", "infinity"]
