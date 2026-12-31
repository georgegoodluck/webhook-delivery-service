# Secrets are generated here and written straight to Parameter Store. Being ephemeral and
# write-only, they never appear in the plan or the state. To rotate one, raise its version.
locals {
  db_password_version    = 1
  encryption_key_version = 1
}

ephemeral "random_password" "db" {
  length  = 32
  special = false
}

ephemeral "random_password" "encryption_key" {
  length  = 32
  special = false
}

resource "aws_ssm_parameter" "db_password" {
  name             = "/${local.name}/db-password"
  type             = "SecureString"
  value_wo         = ephemeral.random_password.db.result
  value_wo_version = local.db_password_version
}

# 32 characters are the 32 bytes AES-256 needs. Do not raise this version alone: endpoint secrets
# already stored could no longer be decrypted.
resource "aws_ssm_parameter" "encryption_key" {
  name             = "/${local.name}/encryption-key"
  type             = "SecureString"
  value_wo         = base64encode(ephemeral.random_password.encryption_key.result)
  value_wo_version = local.encryption_key_version
}

# Read back, so that the database gets the stored password even if a first apply stopped halfway.
ephemeral "aws_ssm_parameter" "db_password" {
  arn = aws_ssm_parameter.db_password.arn
}

resource "aws_ssm_parameter" "config" {
  for_each = {
    "db-host" = aws_db_instance.main.address
    "host"    = local.host
  }
  name  = "/${local.name}/${each.key}"
  type  = "String"
  value = each.value
}

resource "aws_db_subnet_group" "main" {
  name       = local.name
  subnet_ids = aws_subnet.database[*].id
}

resource "aws_db_instance" "main" {
  identifier     = local.name
  engine         = "postgres"
  engine_version = "17"
  instance_class = var.db_instance_class

  db_name             = "webhooks"
  username            = "webhooks"
  password_wo         = ephemeral.aws_ssm_parameter.db_password.value
  password_wo_version = local.db_password_version

  allocated_storage     = 20
  max_allocated_storage = 50
  storage_type          = "gp3"
  storage_encrypted     = true

  db_subnet_group_name   = aws_db_subnet_group.main.name
  vpc_security_group_ids = [aws_security_group.database.id]
  publicly_accessible    = false

  backup_retention_period   = var.db_backup_days
  deletion_protection       = true
  final_snapshot_identifier = "${local.name}-final"
}
