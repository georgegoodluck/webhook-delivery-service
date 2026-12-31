#!/bin/bash
# Creates the AWS side, from AWS CloudShell or any machine signed in to AWS.
# Shows the full plan and changes nothing until you type "yes". Safe to run again.
set -euo pipefail
cd "$(dirname "$0")/terraform"

region=${DEPLOY_REGION:-eu-west-1}
version=1.17.3
work=/tmp/webhook-delivery-service # CloudShell's home folder is too small for the providers
export AWS_REGION=$region AWS_DEFAULT_REGION=$region AWS_PAGER=""
export TF_DATA_DIR=$work/data TF_VAR_region=$region TF_IN_AUTOMATION=1

account=$(aws sts get-caller-identity --query Account --output text)
bucket=webhook-delivery-service-state-$account
echo "Account $account, region $region"

mkdir -p "$work/bin"
if ! "$work/bin/terraform" version 2>/dev/null | grep -q "v$version"; then
  echo "Getting Terraform $version"
  case $(uname -m) in x86_64) arch=amd64 ;; *) arch=arm64 ;; esac
  file=terraform_${version}_linux_$arch.zip
  (
    cd "$work"
    curl -fsSLO "https://releases.hashicorp.com/terraform/$version/$file"
    curl -fsSL "https://releases.hashicorp.com/terraform/$version/terraform_${version}_SHA256SUMS" |
      grep " $file\$" | sha256sum --check --quiet
    unzip -oq "$file" terraform -d bin
    rm "$file"
  )
fi
terraform=$work/bin/terraform

if ! aws s3api head-bucket --bucket "$bucket" 2>/dev/null; then
  echo "Creating the bucket that holds Terraform's state (costs less than a cent a month)"
  aws s3 mb "s3://$bucket" --region "$region"
  aws s3api put-bucket-versioning --bucket "$bucket" --versioning-configuration Status=Enabled
fi

"$terraform" init -reconfigure -input=false \
  -backend-config="bucket=$bucket" -backend-config="region=$region" > /dev/null

# An account can hold one GitHub sign-in provider. Reuse it if something else created it.
providers=$(aws iam list-open-id-connect-providers --output text)
managed=$("$terraform" state list 2>/dev/null || true)
if [[ $providers == *token.actions.githubusercontent.com* &&
  $managed != *aws_iam_openid_connect_provider.github* ]]; then
  export TF_VAR_create_github_oidc_provider=false
fi

"$terraform" plan -input=false -out="$work/plan"
echo
echo "This costs about \$30 to \$35 a month until you remove it."
read -rp 'Type "yes" to create it: ' answer
if [ "$answer" != yes ]; then
  echo "Nothing was created."
  exit 0
fi

"$terraform" apply -input=false "$work/plan"
echo
echo "Done. Add these four variables to the GitHub repository. They are not secret."
"$terraform" output github_variables
