/** Bounds applied while fetching declared model artefacts. */
const ModelDownloadPolicy = {
  concurrency: 2,
  expectedStatus: 200,
  temporarySuffix: ".partial",
} as const;

/** Operator-facing model-download messages. */
const ModelDownloadMessage = {
  digestMismatch: "model does not match the declared sha256 digest",
  downloading: "downloading model",
  invalidEngineSelection: "engine startup requires a model catalog and engine",
  missingLocalAsset:
    "configured engine asset is missing from the model directory",
  publishFailed: "cannot publish downloaded model",
  rejected: "model download rejected with HTTP",
  requestFailed: "model download request failed",
  skipped: "model already present, skipping download",
  unreadableDirectory: "cannot create the model directory",
  verificationFailed: "cannot read back the downloaded model to verify it",
  writeFailed: "cannot write the downloaded model",
} as const;

/** sd-server flags written to the standalone engine's startup file. */
const EngineArgument = {
  catalog: "/catalog",
  cors: "--cors-origins",
  listenIp: "--listen-ip",
  listenPort: "--listen-port",
  modelDirectory: "--model-dir",
  namedControlnet: "--control-net-model",
  vaeTiling: "--vae-tiling",
} as const;

/** Wire format and permissions for the native engine startup file. */
const EngineStartupFile = {
  assetIndex: 1,
  bindAddress: "0.0.0.0",
  firstEngine: 0,
  lineEnding: "\n",
  mode: 0o644,
  namedModelSeparator: "=",
  nameIndex: 0,
  port: "8080",
} as const;

export {
  EngineArgument,
  EngineStartupFile,
  ModelDownloadMessage,
  ModelDownloadPolicy,
};
