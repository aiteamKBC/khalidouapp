FROM python:3.12-slim-bookworm
RUN apt-get update -q && apt-get install -y -q git curl postgresql postgresql-client openssl xz-utils libpango-1.0-0 libpangoft2-1.0-0 procps >/dev/null
COPY --from=node:24-bookworm-slim /usr/local /opt/node
ENV PATH=/usr/local/bin:/usr/lib/postgresql/15/bin:/opt/node/bin:/usr/sbin:/usr/bin:/sbin:/bin
RUN git config --global --add safe.directory '*'
