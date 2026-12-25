# Build from the plugin directory after pnpm build. Smoke test the unmodified Host.
ARG WANWU_HOST_IMAGE=wanwu-host-runtime:dev
FROM ${WANWU_HOST_IMAGE}
COPY dist/package/ /opt/cad/package/
COPY python/check-host.mjs /opt/cad/check-host.mjs
USER node
RUN ET_CAD_PYTHON=/usr/local/bin/python3 ET_CAD_CHECK_FLASH=1 node /opt/cad/check-host.mjs /opt/cad/package
