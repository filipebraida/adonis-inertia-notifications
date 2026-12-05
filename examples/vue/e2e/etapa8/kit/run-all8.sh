#!/bin/bash
# Etapa 8 (Task 8, V9): the kit's Stage 1-7 browser suites, unchanged, on the library d3fd3f3 (D1 apart).
cd "$(dirname "$0")"
: > all8.done
bash run-regression7.sh; cat regression.done >> all8.done
bash run-etapa6-suites.sh; cat etapa6.done >> all8.done
bash prep-db.sh > prep-e7.log 2>&1; echo "prep e7 exit $?" >> all8.done
node e7.mjs > run-a.log 2>&1; echo "e7 A1-A6 exit $?" >> all8.done
node e7.mjs A6T > run-a6t.log 2>&1; echo "e7 A6T exit $?" >> all8.done
node e7-dev.mjs > run-a5.log 2>&1; echo "e7-dev exit $?" >> all8.done
node e7-burst-recheck.mjs 3 > run-a7.log 2>&1; echo "burst exit $?" >> all8.done
echo ALL8-DONE >> all8.done
