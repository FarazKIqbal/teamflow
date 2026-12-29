#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
docker compose version
docker info --format '{{.ServerVersion}}'
if [ ! -e .env ]; then
  umask 077
  set -C
  secret() { od -An -N32 -tx1 /dev/urandom | tr -d ' \n'; }
  password=$(secret)
  token=$(secret)
  [ "${#password}" = 64 ] && [ "${#token}" = 64 ] || exit 1
  {
    printf 'POSTGRES_PASSWORD=%s\n' "$password"
    sed -e "s/teamflow_dev/$password/g" -e "s/replace-with-a-long-random-access-secret/$token/" -e 's/NODE_ENV=development/NODE_ENV=production/' .env.example
  } > .env
else
  echo 'Keeping existing .env and database settings.'
fi
docker compose config --quiet
for port in 3000 4000; do
  if command -v ss >/dev/null && ss -lnt | grep -q ":$port "; then
    echo "Port $port is in use. Check whether TeamFlow is already running."
  fi
done
echo 'Start with docker compose up --build -d'
