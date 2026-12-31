#!/bin/bash
# Runs on the server, as root: deploy.sh <region> <registry> <tag>
# Migrates, starts the new version, and goes back to the previous one if it is not healthy.
set -euo pipefail
cd "$(dirname "$0")"
umask 077

region=$1 registry=$2 tag=$3
previous=$(cat current-tag 2>/dev/null || true)

# "/webhook-delivery-service/db-host <tab> value" becomes DB_HOST=value
settings=$(aws ssm get-parameters-by-path --region "$region" --path /webhook-delivery-service \
  --with-decryption --query 'Parameters[].[Name,Value]' --output text |
  while IFS=$'\t' read -r name value; do
    key=$(basename "$name" | tr 'a-z-' 'A-Z_')
    echo "$key=$value"
  done)

write_env() {
  printf '%s\nREGISTRY=%s\nTAG=%s\n' "$settings" "$registry" "$1" > .env
}

if [ ! -f rds-ca.pem ]; then
  curl -fsSL -o rds-ca.tmp "https://truststore.pki.rds.amazonaws.com/$region/$region-bundle.pem"
  chmod 644 rds-ca.tmp
  mv rds-ca.tmp rds-ca.pem
fi
chmod 644 Caddyfile

aws ecr get-login-password --region "$region" |
  docker login --username AWS --password-stdin "$registry" 2>/dev/null

write_env "$tag"
docker compose pull --quiet
# Migrations must stay compatible with the version still running, which serves until the next line.
docker compose run --rm migrate

if docker compose up --detach --wait --wait-timeout 120; then
  docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile
  echo "$tag" > current-tag
  docker image prune --all --force --filter "until=168h" > /dev/null
  echo "Deployed $tag"
else
  docker compose logs --tail 50 api worker dashboard
  if [ -n "$previous" ]; then
    echo "Going back to $previous"
    write_env "$previous"
    docker compose up --detach --wait --wait-timeout 120
  fi
  exit 1
fi
