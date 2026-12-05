#!/bin/bash
# Etapa 8: (re)starts the Vue example's dev server from the snapshot worktree, in its own process group.
# Extra env on the command line (E2E_ENCRYPT_HISTORY=1 ...). HMR forced to 24691 (VITE_HMR_PORT).
L=$(cd "$(dirname "$0")" && pwd)
X=${E2E_SCRATCH:-/tmp/e2e-scratch}/kitwt/adonis-notifications/examples/vue
if [ -f $L/ex.pgid ]; then kill -- -$(cat $L/ex.pgid) 2>/dev/null; sleep 2; rm -f $L/ex.pgid; fi
for p in $(ps -eo pid,cmd | awk '/ace serve --hmr|bin\/server.ts/ {print $1}'); do
  [ "$(readlink /proc/$p/cwd)" = "$X" ] && kill -9 $p 2>/dev/null
done
sleep 1
cd $X && VITE_HMR_PORT=24691 setsid nohup npm run dev > $L/ex-dev.log 2>&1 < /dev/null &
echo $! > $L/ex.pgid
for i in $(seq 1 60); do curl -s -o /dev/null -w '%{http_code}' localhost:3351/ | grep -q 200 && break; sleep 1; done
ss -ltnp | grep -E ":3351 |:24691 |:24678 "
