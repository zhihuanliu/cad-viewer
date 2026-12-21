ARG WANWU_HOST_IMAGE=wanwu-host-runtime:dev
FROM ${WANWU_HOST_IMAGE} AS cad-python
USER root
COPY --from=ghcr.io/astral-sh/uv:0.14.0 /uv /usr/local/bin/uv
COPY pyproject.toml uv.lock /opt/et-lock/
WORKDIR /opt/et-lock
ENV UV_PROJECT_ENVIRONMENT=/opt/et-cad-python
RUN uv sync --locked --no-dev --no-install-project --no-build --no-python-downloads --python /usr/local/bin/python3.12

FROM ${WANWU_HOST_IMAGE}
COPY --from=cad-python /opt/et-cad-python /opt/et-cad-python
ENV ET_CAD_PYTHON=/opt/et-cad-python/bin/python
USER node
RUN "$ET_CAD_PYTHON" -I -B -c "import ezdxf,matplotlib;print(ezdxf.__version__,matplotlib.__version__)"
