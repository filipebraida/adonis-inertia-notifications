#!/bin/bash
# Etapa 8 / Task 8: every Vue example scenario, one after the other, on a dev server started by
# ex-start.sh (plain history); V4 and the D-1 probe again with history encryption.
cd "$(dirname "$0")"
export E2E_PROFILE_DIR=$(pwd)
: > vue-all.done
bash ex-start.sh > /dev/null
for s in v1-ssr-hydration v2-panel-dialog v3-realtime-actions v5-toaster v6-locale-zone v7-settings v-extra; do
  node $s.mjs > run-$s.log 2>&1; echo "$s exit $?" >> vue-all.done
done
node v4-list-page.mjs plain > run-v4-plain.log 2>&1; echo "v4 plain exit $?" >> vue-all.done
node probe-m7c.mjs plain 5 > run-probe-m7c-plain.log 2>&1; echo "m7c plain exit $?" >> vue-all.done
node probe-m7d.mjs 8 > run-probe-m7d-reload.log 2>&1; echo "m7d exit $?" >> vue-all.done
node v7-v8-raw.mjs > run-v7-v8-raw.log 2>&1; echo "v7-v8-raw exit $?" >> vue-all.done
E2E_ENCRYPT_HISTORY=1 bash ex-start.sh > /dev/null
node v4-list-page.mjs encrypted > run-v4-encrypted.log 2>&1; echo "v4 encrypted exit $?" >> vue-all.done
node probe-m7c.mjs encrypted 5 > run-probe-m7c-encrypted.log 2>&1; echo "m7c encrypted exit $?" >> vue-all.done
bash ex-start.sh > /dev/null
echo ALL-DONE >> vue-all.done
