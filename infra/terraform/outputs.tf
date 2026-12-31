output "url" {
  description = "Where the service will answer"
  value       = "https://${local.host}"
}

output "server_ip" {
  description = "Point your domain's A record here"
  value       = aws_eip.server.public_ip
}

output "github_variables" {
  description = "Add these under Settings > Secrets and variables > Actions > Variables"
  value = {
    AWS_REGION          = var.region
    AWS_DEPLOY_ROLE_ARN = aws_iam_role.deploy.arn
    AWS_INSTANCE_ID     = aws_instance.server.id
    APP_URL             = "https://${local.host}"
  }
}
