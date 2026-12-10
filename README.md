# Image Generation Orchestrator

Asynchronous image inference platform powered by `stable-diffusion.cpp`.

Built with **NestJS + Fastify**, **Effect**, **Drizzle + SQLite**, and **Bun**. Jobs are persisted in a durable queue and scheduled across one or more inference engines.

## Table of contents

- [Image Generation Orchestrator](#image-generation-orchestrator)
  - [Table of contents](#table-of-contents)
  - [Compatibility](#compatibility)
  - [Prerequisites](#prerequisites)
  - [Architecture](#architecture)
  - [Setup](#setup)
  - [Models](#models)
  - [Quickstart](#quickstart)
    - [Production](#production)
    - [Development](#development)
  - [API](#api)
    - [List available models](#list-available-models)
    - [Upload an input image](#upload-an-input-image)
    - [Generate image guides](#generate-image-guides)
    - [Create a generation job](#create-a-generation-job)
    - [Get job state and results](#get-job-state-and-results)
    - [Cancel a job](#cancel-a-job)
    - [Follow job progress](#follow-job-progress)
    - [Get a generated image](#get-a-generated-image)
    - [Get engine states](#get-engine-states)
    - [Get platform metrics](#get-platform-metrics)
    - [Liveness check](#liveness-check)
    - [Readiness check](#readiness-check)
  - [Documentation](#documentation)
  - [Commands](#commands)

## Compatibility

| Backend | Profile  |
| ------- | -------- |
| CPU     | `cpu`    |
| CUDA    | `cuda`   |
| ROCm    | `rocm`   |
| Vulkan  | `vulkan` |
| Metal   | external |

Metal runs through an external `sd-server` configured with `ENGINE_URL`.

## Prerequisites

- [Bun](https://bun.sh/)
- [Docker](https://www.docker.com/) and Docker Compose
- A [`stable-diffusion.cpp`](https://github.com/leejet/stable-diffusion.cpp) compatible model

## Architecture

```mermaid
flowchart LR
    A["Client"]
    B["API"]
    C["Durable queue"]
    D["Scheduler"]
    E["stable-diffusion.cpp"]

    A --> B --> C --> D --> E
    E --> B
```

## Setup

```bash
bun install
cp .env.example .env
```

Configure at least:

```env
PLATFORM_API_KEY=[API_KEY]
```

Models can be placed in the configured model directory or downloaded automatically:

```env
MODEL__SD15=https://huggingface.co/.../model.safetensors
```

## Models

`sd-server` fixes its checkpoint, ControlNet model, VAE and embeddings when it starts. A model alias is therefore **one loaded set of weights**, not one checkpoint file: every combination you want to offer is its own engine process and its own alias.

```yaml
models:
  realistic-vision:
    maxWidth: 2048
    maxHeight: 2048
    features: [ "image-to-image", "inpaint", "lora", "hires" ]
  realistic-vision-depth:
    maxWidth: 2048
    maxHeight: 2048
    features: [ "control-net", "image-to-image", "inpaint", "lora" ]

engines:
  - id: "primary"
    models: [ "realistic-vision" ]
    url: "http://engine:8080"
    # …
  - id: "depth"
    models: [ "realistic-vision-depth" ]
    url: "http://engine-depth:8080"
    # …
```

`features` is what the platform validates a request against, so it must match the flags the engine was launched with. A request using anything the alias does not declare is rejected before it is queued, and readiness warns when an engine does not report a capability one of its aliases promises.

What is selectable _within_ an alias - LoRAs, samplers, schedulers, upscalers - is discovered from the engine and published by [`/v1/models`](#list-available-models).

## Quickstart

### Production

```bash
docker compose --profile [cpu|cuda|rocm|vulkan] up -d
```

### Development

```bash
bun run dev
```

## API

Job, image, model, engine, and metrics routes require the platform bearer key.
The readiness probe at `/health/ready` also requires the key.
Keep that key with trusted callers. Job access is shared by its holders.
The liveness probe and API documentation are public.

Docker Compose publishes the API on loopback by default. For remote clients,
place an HTTPS proxy in front of it or set `PLATFORM_BIND_ADDRESS` to a
specific interface on a trusted network.

Configure each callback receiver by its exact URL in `callbacks.allowedUrls`
or `PLATFORM_CALLBACK_URL`. Set `PLATFORM_CALLBACK_SECRET` to enable signing.
Keep HTTPS and public address checks enabled for external receivers.
For a private HTTP receiver in local development, register the exact URL
and enable `callbacks.allowInsecure` and `callbacks.allowPrivateHosts`.

```http
Authorization: Bearer ${PLATFORM_API_KEY}
```

| Method   | Route                         | Description               |
| -------- | ----------------------------- | ------------------------- |
| `GET`    | `/v1/models`                  | List available models     |
| `POST`   | `/v1/images`                  | Upload an input image     |
| `POST`   | `/v1/images/guides`           | Generate image guides     |
| `POST`   | `/v1/jobs`                    | Create a generation job   |
| `GET`    | `/v1/jobs/:id`                | Get job state and results |
| `DELETE` | `/v1/jobs/:id`                | Cancel a job              |
| `GET`    | `/v1/jobs/:id/events`         | Follow job progress       |
| `GET`    | `/v1/jobs/:id/results/:index` | Get a generated image     |
| `GET`    | `/v1/engines`                 | Get engine states         |
| `GET`    | `/v1/metrics`                 | Get platform metrics      |
| `GET`    | `/health/live`                | Liveness check            |
| `GET`    | `/health/ready`               | Readiness check           |

The machine-readable contract is served by the platform itself:

| Method | Route              | Description          |
| ------ | ------------------ | -------------------- |
| `GET`  | `/v1/docs`         | Swagger UI reference |
| `GET`  | `/v1/openapi.json` | OpenAPI 3.1 document |

Both are unauthenticated: a specification a client cannot read without already
holding a key is of no use to the tooling that consumes it.

Failures share one body across every route, so a client branches on `code` and
never parses `message`:

```json
{
  "code": "JOB_NOT_FOUND",
  "message": "job or result not found"
}
```

### List available models

Everything needed to compose a request: what each alias can do, how large it
goes, and what it offers to select. Poll it before building a request rather
than hard-coding names.

```bash
curl http://localhost:3000/v1/models \
    -H "authorization: Bearer ${PLATFORM_API_KEY}"
```

```json
[
  {
    "available": true,
    "features": ["image-to-image", "inpaint", "lora", "hires"],
    "id": "realistic-vision",
    "loras": [{ "name": "detail-tweaker" }],
    "maxHeight": 2048,
    "maxWidth": 2048,
    "outputFormats": ["png", "jpeg", "webp"],
    "samplers": ["euler_a", "dpmpp2m"],
    "schedulers": ["discrete", "karras"],
    "upscalers": []
  }
]
```

`features` comes from the deployment and is always answered. The selectable lists come from the engine, so they are empty until one has answered a capability probe; `available` reports that. Engines start after the platform is healthy, so `available` is `false` for a short while after a cold start, and a request naming a LoRA, sampler, scheduler or upscaler is answered `503` until it flips.

### Upload an input image

Any generation conditioned on an image references one uploaded here. The body is the raw image - not JSON, not multipart - and the container is read from the bytes rather than trusted from the content type.

```bash
curl -X POST http://localhost:3000/v1/images \
    -H "authorization: Bearer ${PLATFORM_API_KEY}" \
    -H "content-type: image/png" \
    --data-binary @init.png
```

```json
{
  "createdAt": "2026-08-16T09:11:58.004Z",
  "height": 1024,
  "id": "img_5c0b0f2e-1a4c-4a5f-9a54-0c2e1d0f9b31",
  "mimeType": "image/png",
  "sha256": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
  "sizeBytes": 1048576,
  "width": 1024
}
```

An upload outlives the jobs that use it and is collected once it is older than `storage.inputRetentionHours` and no unfinished job still references it. `400` on an unreadable payload or one past `maxImageBytes` or `maxInputPixels`.

### Generate image guides

Send a raw PNG, JPEG, or WebP image within the [upload limits](#upload-an-input-image).
Use `guides=all` for pose, soft edges, and depth, or `guides=pose` for pose alone.

```bash
curl -X POST 'http://localhost:3000/v1/images/guides?guides=all' \
    -H "authorization: Bearer ${PLATFORM_API_KEY}" \
    -H "content-type: image/png" \
    --data-binary @init.png
```

### Create a generation job

Accepts the request into the durable queue and returns immediately with status `queued`. `count`, `steps`, `width` and `height` are bounded by both the public schema and the deployment limits, whichever is stricter.

`mode` decides the image inputs, and defaults to `text-to-image`:

| `mode`           | Requires           | Meaning                         |
| ---------------- | ------------------ | ------------------------------- |
| `text-to-image`  | -                  | Conditioned on the prompt alone |
| `image-to-image` | `image`            | Repaints an existing image      |
| `inpaint`        | `image` and `mask` | Repaints only the masked region |

Everything else is an optional modifier that combines with any mode: `loras`, `controlNet`, `ipAdapter`, `referenceImages`, `hires`, `sampler`, `scheduler`, `clipSkip`, `eta` and `guidance`.

```bash
curl -X POST http://localhost:3000/v1/jobs \
    -H "authorization: Bearer ${PLATFORM_API_KEY}" \
    -H "content-type: application/json" \
    -d '{
      "cfgScale": 7,
      "count": 1,
      "height": 1024,
      "model": "default",
      "negativePrompt": "blurry, low quality",
      "outputFormat": "png",
      "prompt": "a lighthouse in a storm",
      "seed": 42,
      "steps": 30,
      "width": 1024
    }'
```

A request combining img2img, ControlNet, a LoRA and a hires pass is the same route with more fields:

```json
{
  "cfgScale": 7,
  "controlNet": { "image": { "imageId": "img_c1…" }, "strength": 0.9 },
  "count": 1,
  "height": 1024,
  "hires": { "denoisingStrength": 0.4, "scale": 2, "steps": 15 },
  "image": { "imageId": "img_5c0b…" },
  "loras": [{ "name": "detail-tweaker", "weight": 0.8 }],
  "mode": "image-to-image",
  "model": "realistic-vision-depth",
  "prompt": "a lighthouse in a storm",
  "sampler": "euler_a",
  "steps": 30,
  "strength": 0.65,
  "width": 1024
}
```

```json
{
  "cancelRequested": false,
  "createdAt": "2026-08-16T09:12:04.118Z",
  "error": null,
  "id": "9f1ddf57-fa12-42d8-9bd1-9e6e497c84e1",
  "progress": null,
  "request": {
    "cfgScale": 7,
    "count": 1,
    "height": 1024,
    "model": "default",
    "negativePrompt": "blurry, low quality",
    "outputFormat": "png",
    "prompt": "a lighthouse in a storm",
    "seed": 42,
    "steps": 30,
    "width": 1024
  },
  "resultUrls": [],
  "startedAt": null,
  "status": "queued",
  "updatedAt": "2026-08-16T09:12:04.118Z"
}
```

`400` on a schema or limit violation, on a capability the model does not declare, on an unknown image, LoRA, sampler, scheduler or upscaler, and on an inpainting mask whose dimensions do not match its input image. `429` when the caller is rate limited. `503` when the queue is full, when no engine serves the requested model, or when no engine serving it has published its capabilities yet and the request names something selectable.

### Get job state and results

Poll this route to follow the job. `resultUrls` fills once the status reaches `succeeded`; `progress` uses the engine's sampling telemetry and stays `null` until sampling begins. For batches and hires, the platform weights each pass by its requested steps to estimate progress across the whole job.

```bash
curl http://localhost:3000/v1/jobs/9f1ddf57-fa12-42d8-9bd1-9e6e497c84e1 \
    -H "authorization: Bearer ${PLATFORM_API_KEY}"
```

```json
{
  "cancelRequested": false,
  "createdAt": "2026-08-16T09:12:04.118Z",
  "error": null,
  "id": "9f1ddf57-fa12-42d8-9bd1-9e6e497c84e1",
  "progress": {
    "completed": 18,
    "total": 30
  },
  "request": {
    "cfgScale": 7,
    "count": 1,
    "height": 1024,
    "model": "default",
    "negativePrompt": "blurry, low quality",
    "outputFormat": "png",
    "prompt": "a lighthouse in a storm",
    "seed": 42,
    "steps": 30,
    "width": 1024
  },
  "resultUrls": [],
  "startedAt": "2026-08-16T09:12:05.402Z",
  "status": "running",
  "updatedAt": "2026-08-16T09:12:41.906Z"
}
```

A terminal job carries its failure in `error` and its images in `resultUrls`:

```json
{
  "error": {
    "code": "GENERATION_FAILED",
    "message": "image generation failed"
  },
  "status": "failed"
}
```

### Cancel a job

Cancels a queued job immediately. A running job is marked instead, and the dispatcher forwards the request to the engine on its next poll, so the response may still report `running`.

```bash
curl -X DELETE http://localhost:3000/v1/jobs/9f1ddf57-fa12-42d8-9bd1-9e6e497c84e1 \
    -H "authorization: Bearer ${PLATFORM_API_KEY}"
```

Answers `202` with the job, `409` when it is already terminal, `404` when it does not exist.

### Follow job progress

Upgrades to a WebSocket carrying one JSON frame per durable change to the job. The URL names the job, so there is no subscribe message; the credential goes on the upgrade in the same header every other route uses, and a request without it is refused with `401` before the upgrade rather than handed a socket that closes.

```bash
websocat -H "authorization: Bearer ${PLATFORM_API_KEY}" \
    ws://localhost:3000/v1/jobs/9f1ddf57-fa12-42d8-9bd1-9e6e497c84e1/events
```

```json
{
  "eventId": "9f1ddf57-fa12-42d8-9bd1-9e6e497c84e1:4",
  "jobId": "9f1ddf57-fa12-42d8-9bd1-9e6e497c84e1",
  "sequence": 4,
  "type": "progress",
  "completed": 9,
  "total": 30,
  "occurredAt": "2026-09-01T17:31:04.881Z"
}
```

`type` is one of `started`, `progress`, `succeeded`, `failed` or `cancelled`, and the platform hangs up after one of the last three. `completed` and `total` are absent until the engine reports a step count, because a job that has started has no denominator and `0 of 0` would be a claim about the work rather than the absence of one.

**Order by `sequence`, not by arrival, and discard anything not greater than the last you accepted.** Connecting replays the current state, so a frame that arrives later can describe an earlier one. The number is durable and advances on every change to the job, so a client that reconnects after a platform restart carries on from where it was instead of being reset.

This is a convenience on top of the API, never the authority on the outcome. A socket that dropped at the wrong moment would otherwise leave a finished job with no recorded result, which is what `GET /v1/jobs/:id` and the signed callback are for.

### Get a generated image

Streams one image without buffering it. The response carries a strong `ETag` built from the file digest and an immutable cache directive, so a result can be cached indefinitely.

```bash
curl -o image.png \
    http://localhost:3000/v1/jobs/9f1ddf57-fa12-42d8-9bd1-9e6e497c84e1/results/0 \
    -H "authorization: Bearer ${PLATFORM_API_KEY}"
```

The index is zero-based and comes from `resultUrls`; a non-integer index is a `400`, an index beyond the produced images a `404`.

### Get engine states

Lists the engines the scheduler can see. `healthy` accepts work, `degraded` is failing its circuit breaker, `offline` is unreachable.

```bash
curl http://localhost:3000/v1/engines \
    -H "authorization: Bearer ${PLATFORM_API_KEY}"
```

```json
[
  {
    "backend": "cpu",
    "health": "healthy",
    "id": "primary",
    "maxConcurrent": 1,
    "models": ["default"],
    "provider": "stable-diffusion-cpp",
    "running": 1
  }
]
```

`models` lists the aliases an engine serves; what those aliases offer is on [`/v1/models`](#list-available-models).

### Get platform metrics

Bounded counters with no user content and no per-job cardinality, so the response is safe to scrape.

```bash
curl http://localhost:3000/v1/metrics \
    -H "authorization: Bearer ${PLATFORM_API_KEY}"
```

```json
{
  "engines": [
    {
      "backend": "cpu",
      "health": "healthy",
      "id": "primary",
      "maxConcurrent": 1,
      "models": ["default"],
      "provider": "stable-diffusion-cpp",
      "running": 1
    }
  ],
  "queuedJobs": 3
}
```

### Liveness check

Reports process liveness without touching storage or engines. Unauthenticated, so a container runtime can probe it.

```bash
curl http://localhost:3000/health/live
```

```json
{
  "status": "live"
}
```

### Readiness check

Probes durable storage and every configured engine with a three-second
deadline. Answers `503` when readiness cannot be established in that time.

```bash
curl http://localhost:3000/health/ready \
    -H "authorization: Bearer ${PLATFORM_API_KEY}"
```

```json
{
  "enginesAvailable": 1,
  "status": "ready"
}
```

## Documentation

```bash
bun run docs
bun run dev
```

| URL                                     | Description                       |
| --------------------------------------- | --------------------------------- |
| `http://localhost:3000/v1/docs`         | Swagger UI, with a request runner |
| `http://localhost:3000/v1/openapi.json` | OpenAPI 3.1 document              |

## Commands

| Command                     | Description                 |
| --------------------------- | --------------------------- |
| `bun run dev`               | Start development           |
| `bun run build`             | Build the release binary    |
| `bun run verify`            | Run all checks              |
| `bun test`                  | Run tests                   |
| `bun run docs`              | Generate the code reference |
| `bun run docs:serve`        | Serve the code reference    |
| `bun run database:generate` | Generate Drizzle migrations |
