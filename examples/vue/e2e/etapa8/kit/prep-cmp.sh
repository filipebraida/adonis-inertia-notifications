#!/bin/bash
# Etapa 8, comparison run on the Stage 7 library dd819e0 only: its announcements' end is a timestamp
# (the kit's current schema has epoch ms): the empty column's type is switched after the prepare.
D=$(cd "$(dirname "$0")" && pwd)
bash $D/prep-db.sh
docker exec starter-kit-pg-tmp psql -U root -d app_test -c "alter table inbox_announcements alter column expires_at type timestamptz using to_timestamp(expires_at / 1000.0)"
