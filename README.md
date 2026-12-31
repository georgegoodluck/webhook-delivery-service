# Webhook Delivery Service

[![CI](https://github.com/georgegoodluck/webhook-delivery-service/actions/workflows/ci.yml/badge.svg)](https://github.com/georgegoodluck/webhook-delivery-service/actions/workflows/ci.yml)

Publish an event once. Every subscribed endpoint gets a signed HTTP request, failures retry with
growing waits, and each attempt is kept so it can be inspected or replayed.

![The dashboard overview](docs/overview.png)

## Run it

You need Docker.

```sh
docker compose up --build
```

Open <http://localhost:3000> and choose **Try the live demo**. You get a workspace with one healthy,
one flaky and one broken endpoint, so an event shows a success, a recovery and a failure.

![One delivery, with every attempt](docs/delivery.png)

## How it works

```mermaid
flowchart LR
  C[Your app] -->|POST /v1/events| A[API<br/>Fastify]
  D[Dashboard<br/>Next.js] --> A
  A -->|event + deliveries,<br/>one transaction| P[(Postgres)]
  A -->|job per delivery| R[(Redis<br/>BullMQ)]
  R --> W[Workers]
  W -->|claim, record attempt| P
  W -->|signed POST| E[Endpoints]
  W -->|next retry| R
  W -.->|sweep: requeue lost<br/>or abandoned work| P
```

| Part              | What it does                                                          |
| ----------------- | --------------------------------------------------------------------- |
| `packages/core`   | Schema, publishing, delivery, signing, retries, queue                 |
| `apps/api`        | HTTP API, demo workspaces and demo receivers                          |
| `apps/worker`     | Takes jobs from the queue and runs the sweeper                        |
| `apps/dashboard`  | Next.js dashboard. It uses the public API and never sees the database |
| `infra/terraform` | AWS: network, server, RDS, image registry, deploy role                |
| `infra/server`    | What runs on the server, with a deploy script that rolls back         |

## Design decisions

**Postgres is the source of truth, Redis is only a schedule.** An event and its deliveries are
committed together, then queued. If the process dies in between, or Redis loses its data, a sweeper
finds the due rows and queues them again. If Redis is down, publishing still works.

**At least once, not exactly once.** A worker can crash after the receiver answered but before the
result was saved, and nobody can tell that apart from a request that never arrived. The attempt is
made again, with the same `webhook-id`, so receivers can ignore repeats.

**One worker per attempt.** A worker claims a delivery with a conditional update that checks the
attempt number and takes a 60 second lease. Duplicate jobs find nothing to claim. If a worker stalls
past its lease, another takes over, and the late result is discarded.

**Retries.** Waits grow fivefold from 5 seconds up to 6 hours, with 20% jitter, for 9 attempts over
about 17 hours. `Retry-After` is honoured. `410 Gone` stops at once and disables the endpoint, as
do 10 failed deliveries in a row. Demo workspaces use seconds instead of hours.

**Rate limits do not block workers.** Each endpoint has a token bucket in Redis, shared by all
workers. Work over the limit goes back in the queue, without using up an attempt, so a slow endpoint
cannot hold up the others.

**Safe requests to addresses strangers choose.** Private, loopback and cloud metadata addresses are
refused when the socket connects, not just when the URL is saved, which defeats DNS rebinding.
Redirects are not followed, and only the first 4 KB of a response is kept.

**Standard signatures.** Requests follow [Standard Webhooks](https://www.standardwebhooks.com), so
receivers can use an existing library. Rotating a secret signs with both for 24 hours. Secrets are
encrypted at rest with AES-256-GCM, and API keys are stored only as hashes.

## API

Send your key as `Authorization: Bearer wds_…`. To create a workspace and its key:

```sh
docker compose exec api node create-workspace.mjs "My workspace"
```

| Method                 | Path                              |                                                               |
| ---------------------- | --------------------------------- | ------------------------------------------------------------- |
| `POST`                 | `/v1/events`                      | Publish. Send an `Idempotency-Key` to make retries safe       |
| `GET` `POST`           | `/v1/endpoints`                   | List or create                                                |
| `GET` `PATCH` `DELETE` | `/v1/endpoints/:id`               | Read, change or delete                                        |
| `GET`                  | `/v1/endpoints/:id/secret`        | Read the signing secret                                       |
| `POST`                 | `/v1/endpoints/:id/rotate-secret` | Replace the signing secret                                    |
| `POST`                 | `/v1/endpoints/:id/replay`        | Replay failed deliveries, up to 1,000 at a time               |
| `GET`                  | `/v1/deliveries`                  | List. Filter by `status` and `endpointId`, page with `before` |
| `GET`                  | `/v1/deliveries/:id`              | One delivery with every attempt                               |
| `POST`                 | `/v1/deliveries/:id/replay`       | Replay one failed delivery                                    |
| `GET`                  | `/v1/stats`                       | Totals, latency and a time series                             |

```sh
curl http://localhost:4000/v1/events \
  -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: order-1042" \
  -d '{"type": "order.created", "data": {"orderId": "ord_1042"}}'
```

## Develop

You need Node 22 and pnpm 10.

```sh
cp .env.example .env
docker compose up -d postgres redis
pnpm install
pnpm db:migrate
pnpm dev
```

`pnpm test` runs against real Postgres and Redis, in databases of its own. The tests cover signing
(checked with the reference library), retries, idempotency under concurrency, a worker dying
mid-request, Redis losing its data, rate limits across two workers and isolation between workspaces.

## Deploy

Terraform creates one small ARM server and an RDS database. Every push to `main` that passes CI is
built, deployed and checked. See [docs/deploy.md](docs/deploy.md).
