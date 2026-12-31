# Deploying to AWS

This creates resources that cost money: about **$30 to $35 a month** in Ireland (`eu-west-1`) at
on-demand prices. Check the [AWS calculator](https://calculator.aws) before you start.

| Resource                           | Why                                                      |
| ---------------------------------- | -------------------------------------------------------- |
| `t4g.small` server with 20 GB disk | Runs Caddy, the API, the worker, the dashboard and Redis |
| `db.t4g.micro` Postgres with 20 GB | Backups and patching are handled by RDS                  |
| One public IPv4 address            | HTTPS for the site                                       |

There is no load balancer or NAT gateway. They would roughly double the bill, and one server does
not need them. The cost is a few seconds of downtime per deployment and no failover. The API and the
worker keep no state, so moving them to ECS behind a load balancer needs no code changes.

## Set up, once

1. Open [AWS CloudShell](https://eu-west-1.console.aws.amazon.com/cloudshell/home?region=eu-west-1),
   a terminal in the AWS console that is already signed in, and run:

   ```sh
   git clone https://github.com/georgegoodluck/webhook-delivery-service
   bash webhook-delivery-service/infra/setup.sh
   ```

2. Read the plan it prints, then type `yes`. The database takes about ten minutes. The script can
   be run again at any time, for example after changing the Terraform files.

3. Copy the four values it prints into the repository, under
   **Settings > Secrets and variables > Actions > Variables**. They are not secret.

4. Push to `main`, or re-run the latest CI run. The site answers at the `url` output.

Until step 3 is done, CI builds and tests but does not deploy.

## Your own domain

Without a domain the site uses a free `sslip.io` name made from the server's address. To use yours,
point its A record at the server's address, run the script again with
`TF_VAR_domain=hooks.example.com` in front (then and every later time), update the `APP_URL` variable, and deploy again.

## Operate

- **Shell:** `aws ssm start-session --target INSTANCE_ID`. No SSH port is open.
- **Logs:** `cd /opt/webhook-delivery-service && sudo docker compose logs -f api worker`
- **New workspace:** `sudo docker compose exec api node create-workspace.mjs "Name"`
- **Roll back:** a version that does not start is rolled back by itself. For anything else, revert
  the commit and push.

## Remove everything

Set `deletion_protection` to `false` in `database.tf` and run the script again. Then, in the same
CloudShell session, run this in `infra/terraform`:

```sh
TF_DATA_DIR=/tmp/webhook-delivery-service/data /tmp/webhook-delivery-service/bin/terraform destroy
```

A final database snapshot is kept, and costs a little until you delete it.
