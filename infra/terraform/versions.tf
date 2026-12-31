terraform {
  required_version = ">= 1.11" # write-only arguments keep secrets out of the state file

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.75"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.7"
    }
  }

  # Bucket and region are passed to `terraform init`, see docs/deploy.md.
  backend "s3" {
    key          = "webhook-delivery-service/terraform.tfstate"
    encrypt      = true
    use_lockfile = true
  }
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { Project = local.name, ManagedBy = "terraform" }
  }
}
