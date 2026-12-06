ARG BASE_IMAGE=dec026-local-capture:desktop-e4a90d4
FROM ${BASE_IMAGE}
WORKDIR /app
RUN cp package-lock.json /opt/dec026-base-package-lock.json
COPY . .
RUN cmp package-lock.json /opt/dec026-base-package-lock.json && npm run build
RUN python3 -c "import sys; sys.path.insert(0,'packages/eval/scripts'); from run_native_preflight import restore_candidate_identity; restore_candidate_identity()"

ARG BUNDLED_NATIVE=0
RUN if [ "$BUNDLED_NATIVE" = 1 ]; then ./node_modules/.bin/tsc -b --force packages/app/tsconfig.server.json && node scripts/dec026-stage-native-fixtures.mjs /opt/dec026-compiled; fi
