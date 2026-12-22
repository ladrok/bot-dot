# botdot desktop: cua's Ubuntu/XFCE computer with Camoufox as the web browser.
# Built automatically by botdot the first time a bot needs a computer.
# Reviewed 2026-09-29; the index contains both amd64 and arm64.
ARG BASE=public.ecr.aws/k5j5w0x5/cua-ubuntu-24.04:docker-latest@sha256:c67f330f287b0e5124f57c64bcf06a7e4b90208186c3036e1312b15d854f6d13
# micromamba 2.9.0, as in botdot's own image: the bot installs programs from conda-forge into its home with it,
# without root (botdot-install, ADR 032). One program per architecture, pinned by the sha256 its release publishes.
FROM scratch AS micromamba-amd64
ADD --checksum=sha256:366cd9cd8be14df1ab8ed50352a82111082a36686b2d389fdb79a92c3fafb3e3 \
    https://github.com/mamba-org/micromamba-releases/releases/download/2.9.0-0/micromamba-linux-64 /micromamba
FROM scratch AS micromamba-arm64
ADD --checksum=sha256:9f93b974adcb4d166996af969b6cd371287d1a3e52733704727884d9b74cb7a7 \
    https://github.com/mamba-org/micromamba-releases/releases/download/2.9.0-0/micromamba-linux-aarch64 /micromamba
FROM micromamba-${TARGETARCH} AS micromamba

# Chrome for Testing's headless shell, for the tools that render web pages into images and video (Puppeteer,
# Hyperframes): they download it on first use otherwise, about 120 MB, which at a slow host's speed took longer than
# a bot's command may (Quotz on hq, 2026-11-04). It exists for amd64 only; an arm64 computer goes without it, and
# then nothing points at it.
FROM ${BASE} AS desktop-arm64
FROM ${BASE} AS desktop-amd64
ENV HYPERFRAMES_BROWSER_PATH=/opt/chrome-headless-shell/chrome-headless-shell
FROM desktop-${TARGETARCH}
USER root

# The upstream VM-derived filesystem includes a guest kernel. Containers use the host
# kernel: remove its unused boot image, modules, tools and development headers, including
# libc6-dev (which depends on linux-libc-dev). Runtime libc and desktop libraries stay.
RUN dpkg-query -W -f='${binary:Package} ${db:Status-Status}\n' \
    | awk '$2 == "installed" && $1 ~ /^linux-(image|headers|modules|tools|virtual|libc-dev)/ { print $1 }' \
    | xargs -r apt-get purge -y \
 && rm -rf /var/lib/apt/lists/*

# OpenSSH's client: ssh, and the ssh-agent and ssh-add through which run_with_ssh_key lends a bot a saved SSH key
# without showing it (lib/computers.js runWithSshKey, #44), and sudo, which every bot has (ADR 035). Installed
# whether or not the base already has them.
# This step leaves SSH host keys in /etc/ssh (the image's secret scan found them): removed in this same step, so no
# layer keeps private keys every computer would share. No computer runs an SSH server.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssh-client sudo \
 && rm -f /etc/ssh/ssh_host_*_key /etc/ssh/ssh_host_*_key.pub \
 && rm -rf /var/lib/apt/lists/*

# Fix inherited tar, FastMCP and PyJWT vulnerabilities through their owning applications.
# cua-computer-server 0.3.46 supports FastMCP 3.2; older releases require vulnerable 2.x. It asks for any FastAPI
# from 0.111, but FastAPI 0.145 refuses its websocket_max_size and it ends at its start: 0.144.0 is pinned (#601).
# PyJWT 2.14.0 fixes CVE-2026-102268 (2.15.1 is pinned); it arrives there as a dependency, at 2.13.0.
# Authlib 1.9.1 fixes CVE-2026-96760 (fixed from 1.9.0; 1.9.5 is pinned); FastMCP brings it at 1.7.2 (#660).
# FastMCP stays on 3.2: cua-computer-server 0.3.46 asks for fastmcp<3.3, so 4.x waits for a cua release that takes it.
# proxy-addr 2.0.8 fixes CVE-2026-90711; the base's supergateway brings 2.0.7 with its express.
# cross-spawn 7.1.2 fixes CVE-2026-137199 (fixed from 7.1.0); the base's supergateway brings 7.0.6 through its MCP SDK, and npm 10.x
# bundles 7.0.6 itself up to 10.9.11, so npm 11.21.3 (it bundles none) replaces 10.9.9. The last check fails the build if a 7.0.6 is left.
# Pillow 13.0.0 fixes CVE-2026-112403 and certifi 2026.10.19 GHSA-6q48-6c7w-9gw2 (2026.10.23 is pinned); both come as dependencies.
# pip 26.3 vendors certifi 2026.10.23 too: the venv's pip 26.2.1 carries its own copy at 2026.6.17.
RUN npm install -g npm@11.21.3 \
 && npm --prefix /usr/lib/node_modules/supergateway install --omit=dev --no-save --no-audit --no-fund 'proxy-addr@2.0.8' 'cross-spawn@7.1.2' \
 && npm --prefix /usr/lib/node_modules/supergateway ls --omit=dev proxy-addr cross-spawn \
 && stale="$(find /usr/lib/node_modules -path '*/cross-spawn/package.json' -exec grep -LE '"version": "(7\.[1-9][0-9]*|[89]|[1-9][0-9])\.' {} +)" \
 && { test -z "$stale" || { echo "cross-spawn older than 7.1.0 left in: $stale" >&2; exit 1; }; } \
 && npm cache clean --force \
 && /opt/computer-server/venv/bin/pip install --no-cache-dir 'pip==26.3' \
 && /opt/computer-server/venv/bin/pip install --no-cache-dir \
      'cua-computer-server==0.3.46' 'fastapi==0.144.0' 'fastmcp==3.2.4' 'PyJWT==2.15.1' 'authlib==1.9.5' 'pillow==13.0.0' 'certifi==2026.10.23' \
 && /opt/computer-server/venv/bin/pip check

# The headless shell, pinned by the sha256 of its archive (the version Hyperframes 0.9 asks for), with the libraries
# it needs; it runs once here so a missing one fails the build, not a bot's render.
ARG TARGETARCH
RUN if [ "$TARGETARCH" = amd64 ]; then \
      apt-get update \
   && apt-get install -y --no-install-recommends ca-certificates curl unzip libnss3 libnspr4 libatk1.0-0t64 libatk-bridge2.0-0t64 libcups2t64 \
        libdrm2 libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libpango-1.0-0 libcairo2 libasound2t64 \
   && curl -fsSL -o /tmp/chrome-headless-shell.zip \
        https://storage.googleapis.com/chrome-for-testing-public/152.0.7977.30/linux64/chrome-headless-shell-linux64.zip \
   && echo '1b150320178ecabe39726bcf3198ebb896ba2b7a07d870db1710914c42d55221  /tmp/chrome-headless-shell.zip' | sha256sum -c - \
   && unzip -q /tmp/chrome-headless-shell.zip -d /opt \
   && mv /opt/chrome-headless-shell-linux64 /opt/chrome-headless-shell \
   && rm /tmp/chrome-headless-shell.zip \
   && chmod -R a+rX,go-w /opt/chrome-headless-shell \
   && /opt/chrome-headless-shell/chrome-headless-shell --version \
   && rm -rf /var/lib/apt/lists/*; \
    fi

# Every bot of the account works on this computer as `box`, with passwordless sudo (ADR 035): there is no wall between
# bots here. Camoufox and botdot's bridge into it run as `browser`, whose home and bridge socket a program of the
# bots cannot open without sudo, and which may write into box's Downloads folder (#311). /workspace is shared by the
# bots. The container runs as `box` (lib/computers.js), so the desktop's services write their logs and pid as it.
# Each bot's Camoufox keeps its own profile in /home/browser/profiles/<bot> (#105).
RUN useradd --create-home --shell /bin/bash box \
 && useradd --create-home --shell /usr/sbin/nologin --groups box browser \
 && printf 'box ALL=(ALL:ALL) NOPASSWD: ALL\n' > /etc/sudoers.d/botdot-box \
 && chmod 0440 /etc/sudoers.d/botdot-box \
 && visudo -cf /etc/sudoers.d/botdot-box \
 && chmod 0700 /home/browser \
 && install -d -o browser -g browser -m 0700 /home/browser/profiles \
 && install -d -o box -g box -m 2775 /home/box/Downloads /workspace \
 && install -d -o browser -g browser -m 0700 /run/botdot-browser \
 && install -d -o box -g box -m 0755 /run/botdot-desktop /var/log/supervisor \
 && install -d -m 1777 /tmp/.X11-unix /tmp/.ICE-unix

# Camoufox (anti-detect Firefox) via its Python launcher, in its own venv. The browser itself is fetched into
# CAMOUFOX_CACHE, root's like the launcher, so that not even the browser user can change what botdot types
# through (#311); the bridge gives the launcher that folder (lib/computers.js). The launcher writes its font
# settings into camoufox/fontconfig there on every start, so only that folder is the browser user's. Root in the
# computer had no right to chown when this was written (--cap-drop ALL, ADR 021), so the image makes it.
# Launcher 0.5.9 pairs with exactly one browser build (its browser-pin.json: 158.0.1-beta.41), and a bare
# `camoufox fetch` installs that build, the GeoIP database and fpgen's pinned fingerprint model (in the venv's
# fpgen/data, read-only to the browser user like the rest). So bumping the launcher bumps the browser.
# indexed-zstd, which fpgen needs, has arm64 wheels since 1.7.2. certifi 2026.10.19 fixes GHSA-6q48-6c7w-9gw2
# in what requests brings.
# orjson is held at 3.10.5 for CVE-2026-120506 (critical: 3.10.6 to 3.13.0 and some 3.8 wheels write past the buffer
# when nested arrays are serialized), which no release fixed on 2026-12-22 (#2535). The launcher and fpgen import it
# and take any version, so an unpinned install brings the newest. 3.10.5 has wheels up to Python 3.12, this image's.
# The pin goes, here and in the two kits (botdot-boat-kit, botdot-own-kit), once a release fixes that CVE.
# `fetch` asks api.github.com for the release, and GitHub's machines share their addresses, so without a login that
# call was refused at random ("rate limit exceeded"). images.yml gives the build its own token as the secret
# github_token, which camoufox reads from GITHUB_TOKEN: only for this one command, in a subshell, and as a secret
# mount, so it is in no layer, build argument or image variable. The secret is optional: a build without it
# (botdot's own, on the owner's machine) fetches as before, and an empty token is never sent.
RUN --mount=type=secret,id=github_token,required=false \
 python3 -m venv /opt/camoufox \
 && /opt/camoufox/bin/pip install --no-cache-dir 'camoufox[geoip]==0.5.9' 'certifi==2026.10.23' 'orjson==3.10.5' \
 && ( if [ -s /run/secrets/github_token ]; then GITHUB_TOKEN="$(cat /run/secrets/github_token)"; export GITHUB_TOKEN; fi; \
      XDG_CACHE_HOME=/opt/camoufox-cache /opt/camoufox/bin/python -m camoufox fetch ) \
 # Fail here, not at the first launch, if the browser or the fingerprint model is missing.
 && XDG_CACHE_HOME=/opt/camoufox-cache /opt/camoufox/bin/python -c "from camoufox.multiversion import get_active_path; from camoufox.fpgen_model import is_pinned; import sys; sys.exit(0 if get_active_path() and is_pinned() else \"Camoufox was not installed\")" \
 && chmod -R a+rX,go-w /opt/camoufox-cache \
 && install -d -o browser -g browser -m 0700 /opt/camoufox-cache/camoufox/fontconfig

COPY camoufox-browser /usr/local/bin/camoufox-browser
COPY botdot-desktop /usr/local/bin/botdot-desktop
COPY botdot-xstartup /usr/local/bin/botdot-xstartup
# Each bot's screen: one supervisord with this per bot, started by botdot on the bot's first computer tool (#105).
COPY botdot-screen.conf /etc/supervisor/botdot-screen.conf
COPY camoufox.desktop /usr/share/applications/camoufox.desktop
COPY camoufox-helper.desktop /usr/share/xfce4/helpers/camoufox.desktop
# The bots' installs into box's home without sudo, and the computer's one device on the owner's tailnet, run by root (#106).
COPY --from=micromamba --chmod=0755 /micromamba /usr/local/bin/micromamba
COPY botdot-install /usr/local/bin/botdot-install
COPY botdot-tailscale /usr/local/bin/botdot-tailscale

# Make it the default browser everywhere: XFCE's web-browser launcher, xdg-open and x-www-browser.
RUN chmod 755 /usr/local/bin/camoufox-browser /usr/local/bin/botdot-desktop /usr/local/bin/botdot-xstartup /usr/local/bin/botdot-install /usr/local/bin/botdot-tailscale \
 && mkdir -p /etc/xdg/xfce4 && printf 'WebBrowser=camoufox\n' > /etc/xdg/xfce4/helpers.rc \
 && mkdir -p /home/box/.config/xfce4 && printf 'WebBrowser=camoufox\n' > /home/box/.config/xfce4/helpers.rc \
 && update-alternatives --install /usr/bin/x-www-browser x-www-browser /usr/local/bin/camoufox-browser 300 \
 && update-alternatives --set x-www-browser /usr/local/bin/camoufox-browser \
 && printf '[Default Applications]\ntext/html=camoufox.desktop\nx-scheme-handler/http=camoufox.desktop\nx-scheme-handler/https=camoufox.desktop\n' > /home/box/.config/mimeapps.list \
 && chown -R box:box /home/box/.config

LABEL botdot.desktop="camoufox" botdot.user-version="2"
