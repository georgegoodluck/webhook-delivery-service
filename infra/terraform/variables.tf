variable "region" {
  description = "AWS region"
  type        = string
  default     = "eu-west-1"
}

variable "github_repository" {
  description = "Repository allowed to deploy, as owner/name"
  type        = string
  default     = "georgegoodluck/webhook-delivery-service"
}

variable "domain" {
  description = "Domain that points to the server. Empty uses a free sslip.io name made from its address."
  type        = string
  default     = ""
}

variable "instance_type" {
  description = "ARM instance type"
  type        = string
  default     = "t4g.small"
}

variable "db_instance_class" {
  description = "RDS instance class"
  type        = string
  default     = "db.t4g.micro"
}

variable "db_backup_days" {
  description = "Days of automatic backups. New AWS accounts on the free plan may only allow 1."
  type        = number
  default     = 1
}

variable "create_github_oidc_provider" {
  description = "Set to false if the account already has GitHub's OIDC provider. It allows only one."
  type        = bool
  default     = true
}
