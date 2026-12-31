#!/bin/bash
# Runs in CI: copies this folder to the server and runs deploy.sh there, both through SSM.
set -euo pipefail
cd "$(dirname "$0")"
: "${AWS_REGION:?}" "${INSTANCE_ID:?}" "${REGISTRY:?}" "${TAG:?}"

files=$(tar -czf - compose.yaml Caddyfile deploy.sh | base64 | tr -d '\n')
dir=/opt/webhook-delivery-service
parameters=$(jq -n --arg files "$files" --arg dir "$dir" --arg args "$AWS_REGION $REGISTRY $TAG" '{
  executionTimeout: ["600"],
  commands: [
    "set -eu",
    "mkdir -p \($dir)",
    "echo \($files) | base64 -d | tar -xzf - -C \($dir)",
    "bash \($dir)/deploy.sh \($args)"
  ]
}')

id=$(aws ssm send-command --instance-ids "$INSTANCE_ID" --document-name AWS-RunShellScript \
  --comment "Deploy $TAG" --parameters "$parameters" --query Command.CommandId --output text)

status=Pending
for _ in $(seq 130); do
  sleep 5
  status=$(aws ssm get-command-invocation --command-id "$id" --instance-id "$INSTANCE_ID" \
    --query Status --output text 2>/dev/null || echo Pending)
  case $status in Pending | InProgress | Delayed) ;; *) break ;; esac
done

aws ssm get-command-invocation --command-id "$id" --instance-id "$INSTANCE_ID" \
  --query '[StandardOutputContent,StandardErrorContent]' --output text
echo "Status: $status"
[ "$status" = Success ]
