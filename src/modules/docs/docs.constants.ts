/** OpenAPI specification version the document declares. */
const OpenApiVersion: string = "3.1.0";

/** JSON Schema keyword introducing a reference, spelled as the spec requires. */
const OpenApiRefKey = "$ref" as const;

/** Location the generated component schemas are referenced from. */
const OpenApiDefinitionPath: string = "#/components/schemas/";

/** JSON Schema dialect Effect targets when generating the component schemas. */
const OpenApiTarget = "openApi3.1" as const;

/** Document metadata shown at the top of the rendered reference. */
const DocsInfo = {
  description:
    "Asynchronous image generation. A job is accepted immediately, sampled by " +
    "an inference engine, and polled until it reaches a terminal status.",
  title: "Image Generation Orchestrator",
  version: "1.0.0",
} as const;

/** Security scheme name referenced by every protected operation. */
const DocsSecurityScheme = {
  bearerFormat: "opaque",
  name: "bearerAuth",
  scheme: "bearer",
  type: "http",
} as const;

/** Groups the operations are listed under. */
const DocsTag = {
  engines: "Engines",
  health: "Health",
  images: "Images",
  jobs: "Jobs",
  metrics: "Metrics",
  models: "Models",
} as const;

/** What each group covers. */
const DocsTagDescription = {
  engines: "Inference engines the scheduler can reach.",
  health: "Process liveness and authenticated dependency readiness probes.",
  images: "Uploading the images a generation is conditioned on.",
  jobs: "Submitting, following and cancelling generations.",
  metrics: "Queue and engine counters.",
  models: "What each model alias can generate, and what it offers to select.",
} as const;

/** Stable operation identifiers client generators use as method names. */
const DocsOperationId = {
  cancelJob: "cancelJob",
  createJob: "createJob",
  getJob: "getJob",
  getResult: "getResult",
  healthLive: "healthLive",
  healthReady: "healthReady",
  listEngines: "listEngines",
  listModels: "listModels",
  metrics: "getMetrics",
  uploadImage: "uploadImage",
} as const;

/** Media types the document references. */
const DocsMediaType = {
  html: "text/html",
  imageAny: "image/*",
  jpeg: "image/jpeg",
  json: "application/json",
  png: "image/png",
  webp: "image/webp",
} as const;

/** Response status codes described by the document. */
const DocsStatus = {
  accepted: "202",
  badRequest: "400",
  conflict: "409",
  created: "201",
  notFound: "404",
  ok: "200",
  serviceUnavailable: "503",
  tooManyRequests: "429",
  unauthorized: "401",
} as const;

/** Component schema names the operations reference. */
const DocsSchemaName = {
  engineList: "EngineList",
  engineView: "EngineView",
  error: "PublicError",
  healthLive: "HealthLive",
  healthReady: "HealthReady",
  inputImage: "InputImage",
  job: "Job",
  jobCreateRequest: "JobCreateRequest",
  metrics: "Metrics",
  modelList: "ModelList",
  modelView: "Model",
} as const;

/** Operation summaries, kept out of the document builder. */
const DocsSummary = {
  cancelJob: "Cancel a job",
  createJob: "Create a generation job",
  getJob: "Get job state and results",
  getResult: "Download a generated image",
  healthLive: "Liveness probe",
  healthReady: "Readiness probe",
  listEngines: "List engine states",
  listModels: "List available models",
  metrics: "Get platform metrics",
  uploadImage: "Upload an input image",
} as const;

/** Operation descriptions explaining the parts a summary cannot carry. */
const DocsOperation = {
  authentication:
    "Every /v1 route requires the platform API key as a bearer token. The " +
    "health probes are the only unauthenticated routes.",
  cancelJob:
    "Cancels a queued job immediately, or records a cancellation request that " +
    "the dispatcher forwards to the engine on its next poll. Always returns " +
    "the job, whose status may still be running until the engine acknowledges.",
  createJob:
    "Accepts the request into the durable queue and returns immediately. The " +
    "job starts in the queued status; poll it to follow progress. mode " +
    "decides which image inputs the request carries and defaults to " +
    "text-to-image; every other conditioning field is an optional modifier " +
    "that combines with any mode. Anything the target model does not declare " +
    "in /v1/models is rejected before the job is queued.",
  getJob:
    "Returns the durable job state. resultUrls is populated once the status " +
    "reaches succeeded, and progress is present only while an engine that " +
    "reports sampling steps is running the job.",
  getResult:
    "Streams one generated image. The response carries a strong ETag built " +
    "from the file digest and an immutable cache directive, so a result can " +
    "be cached indefinitely.",
  healthLive:
    "Reports process liveness without touching storage or engines. " +
    "Unauthenticated, so a container runtime can probe it.",
  healthReady:
    "Probes durable storage and every configured engine. Fails while no " +
    "engine can serve a generation, which keeps traffic away during startup.",
  listEngines:
    "Lists the engines the scheduler can see, with their health and current " +
    "load. Neither prompts nor credentials are exposed.",
  listModels:
    "Lists every configured model alias with the capabilities it declares, " +
    "its dimension bounds, and the LoRAs, samplers, schedulers and upscalers " +
    "it offers. The selectable lists are empty until an engine serving the " +
    "alias has answered a capability probe, which available reports.",
  metrics:
    "Returns bounded queue and engine counters. No user content and no " +
    "per-job cardinality, so the response is safe to scrape.",
  uploadImage:
    "Stores one image and returns the identifier a generation references. " +
    "The body is the raw image, not JSON or multipart, and its container is " +
    "read from the payload rather than trusted from the content type. An " +
    "upload outlives the jobs that use it and is collected once no unfinished " +
    "job still references it.",
} as const;

/** Response descriptions shared by several operations. */
const DocsResponse = {
  accepted: "Cancellation accepted.",
  badRequest: "The request body or a path parameter failed validation.",
  conflict: "The job is already terminal and cannot be cancelled.",
  created: "The job was queued.",
  engineList: "Engine states visible to the scheduler.",
  healthLive: "The process is running.",
  healthReady: "Storage is reachable and at least one engine can generate.",
  imageCreated: "The image was stored.",
  job: "Current durable job state.",
  metrics: "Current queue and engine counters.",
  modelList: "Every configured model alias and what it currently offers.",
  notFound: "No such job, or no result at that index.",
  result: "The generated image.",
  serviceUnavailable:
    "Storage or every engine is unavailable, or the queue is full.",
  tooManyRequests:
    "The caller exceeded its rate limit. Retry after the advertised delay.",
  unauthorized: "The bearer token is missing or invalid.",
  unreadableImage:
    "The payload is not a readable PNG, JPEG or WebP, or it exceeds a limit.",
} as const;

/** Parameter descriptions. */
const DocsParameter = {
  jobId: "Identifier returned when the job was created.",
  resultIndex: "Zero-based index of the image within the job results.",
} as const;

/** Description of the raw image body the upload route accepts. */
const DocsRequestBody = {
  uploadImage: "Raw PNG, JPEG or WebP bytes.",
} as const;

/** Field descriptions carried into the generated component schemas. */
const DocsDescription = {
  cancelRequested: "Whether a cancellation was requested and not yet applied.",
  createdAt: "ISO 8601 instant the job entered the queue.",
  engine: "Scheduler-visible state of one configured engine.",
  engineHealth:
    "healthy accepts work, degraded is failing its circuit breaker, offline " +
    "is unreachable.",
  engineModels: "Models this engine can serve.",
  enginesAvailable: "Number of engines that can currently serve a generation.",
  error: "Uniform error body returned by every failing route.",
  errorCode: "Stable machine-readable code, safe to branch on.",
  errorMessage: "Human-readable summary, never carrying internal details.",
  healthLive: "Liveness probe body.",
  healthReady: "Readiness probe body.",
  imageCreatedAt: "ISO 8601 instant the image was stored.",
  imageDigest: "SHA-256 of the stored bytes, in lower-case hexadecimal.",
  imageHeight: "Height read from the image header, in pixels.",
  imageId: "Identifier a generation request uses to reference this image.",
  imageMimeType: "Container detected in the payload, not the declared one.",
  imageSizeBytes: "Stored size of the image.",
  imageWidth: "Width read from the image header, in pixels.",
  inputImage: "One image stored as generation input.",
  job: "Public representation of one generation job.",
  jobError: "Failure that made the job terminal, null until then.",
  jobId: "Durable job identifier.",
  maxConcurrent: "Generations this engine runs in parallel.",
  metrics: "Bounded operational counters.",
  model: "One model alias and everything it offers to a request.",
  modelAvailable:
    "Whether an engine serving this alias has reported its capabilities. " +
    "While false the selectable lists are empty and a request naming any of " +
    "them is answered with 503.",
  modelControlNets:
    "Registered model IDs accepted by the ordered controlNets list.",
  modelFeatures:
    "Capabilities this alias declares. Requesting anything absent here is " +
    "rejected before the job is queued; text-to-image is always available.",
  modelId: "Alias a generation request names in its model field.",
  modelLoras: "LoRAs a request may select by name.",
  modelMaxHeight: "Largest height this alias accepts, in pixels.",
  modelMaxWidth: "Largest width this alias accepts, in pixels.",
  modelOutputFormats: "Formats the engine can encode a result in.",
  modelSamplers: "Sampling methods a request may select.",
  modelSchedulers: "Sigma schedules a request may select.",
  modelUpscalers: "Upscalers a hires pass may select.",
  progress:
    "Sampling progress across the whole job, null until an engine reports it. For multi-pass jobs, per-pass progress is weighted by the requested steps.",
  progressCompleted: "Sampling steps completed or estimated across the job.",
  progressTotal: "Sampling steps the whole job is expected to run.",
  queuedJobs: "Jobs waiting for an engine.",
  resultUrls: "Result routes, populated once the job succeeds.",
  retryAfterSeconds: "Delay before the caller should retry.",
  running: "Generations this engine is running right now.",
  startedAt: "ISO 8601 instant an engine began the job, null while queued.",
  updatedAt: "ISO 8601 instant of the last durable change.",
} as const;

/**
 * Swagger UI is loaded from a CDN rather than vendored.
 *
 * The application ships as a single compiled executable, so serving the UI
 * assets would mean embedding a few megabytes of JavaScript in the binary and
 * carrying a static-file route. The machine-readable document at the OpenAPI
 * route is the contract; this page is only a convenience, and an air-gapped
 * deployment can point any local viewer at that route instead.
 *
 * The version is pinned and both assets carry a subresource integrity digest:
 * the page accepts an API key in its authorize dialog, so a swapped script
 * would be handed live credentials. Bumping the version means recomputing both
 * digests with `openssl dgst -sha384 -binary <file> | openssl base64 -A`.
 */
const DocsUi = {
  bundleIntegrity:
    "sha384-PsJla434CobCNv3y1K4wRavOqkUAvwGEQEfbUmI98CCqqGCJsmuDsgIjM6ZQQODP",
  bundleUrl:
    "https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.32.13/swagger-ui-bundle.js",
  stylesheetIntegrity:
    "sha384-tRpWwikYYdk1+1Mu0osh0Tz/Ay5xgS+s/Nf2Aa7GVAFtZLFdJlAbozfrq4g+xHBK",
  stylesheetUrl:
    "https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.32.13/swagger-ui.css",
  title: `${DocsInfo.title} API`,
} as const;

export {
  DocsDescription,
  DocsInfo,
  DocsMediaType,
  DocsOperation,
  DocsOperationId,
  DocsParameter,
  DocsRequestBody,
  DocsResponse,
  DocsSchemaName,
  DocsSecurityScheme,
  DocsStatus,
  DocsSummary,
  DocsTag,
  DocsTagDescription,
  DocsUi,
  OpenApiDefinitionPath,
  OpenApiRefKey,
  OpenApiTarget,
  OpenApiVersion,
};
