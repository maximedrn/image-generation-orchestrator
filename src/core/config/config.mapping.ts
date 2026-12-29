import { ModelFamily } from "@app/core/config/config.constants";
import type {
  ConfigOverlay,
  EngineConfig,
  ModelDownload,
  PlatformConfig,
} from "@app/core/config/config.types";
import {
  listModelAssets,
  type ModelAssets,
} from "@app/core/config/schema/model-assets.schema";
import type { PlatformConfigFile } from "@app/core/config/schema/platform.schema";

/**
 * Applies the environment overlay to one configured engine.
 *
 * @param {EngineConfig} engine - Engine decoded from the YAML document.
 * @param {ConfigOverlay} overlay - Environment overrides.
 * @return {EngineConfig} Engine with backend and URL overrides applied.
 */
const overlayEngine = (
  engine: EngineConfig,
  overlay: ConfigOverlay,
): EngineConfig => ({
  ...engine,
  backend: overlay.engineBackend ?? engine.backend,
  url: overlay.engineUrl ?? engine.url,
});

/**
 * Collects the catalog entries that have a remote source.
 * @param {ModelAssets} assets - Configured model files.
 * @return {ReadonlyArray<ModelDownload>} Downloads in catalog order.
 */
const assetDownloads = (assets: ModelAssets): readonly ModelDownload[] => {
  const downloads: ModelDownload[] = [];
  for (const asset of listModelAssets(assets)) {
    if (asset.url) {
      downloads.push({
        name: asset.file,
        sha256: asset.sha256.toLowerCase(),
        url: asset.url,
        verifyExisting: true,
      });
    }
  }
  return downloads;
};

/**
 * Merges the decoded YAML document with its environment overlay.
 *
 * @param {PlatformConfigFile} decoded - Structurally validated YAML document.
 * @param {ConfigOverlay} overlay - Environment overrides.
 * @return {PlatformConfig} Fully resolved immutable configuration.
 */
const mergeConfig = (
  decoded: PlatformConfigFile,
  overlay: ConfigOverlay,
): PlatformConfig => ({
  callbacks: {
    ...decoded.callbacks,
    allowedUrls: overlay.callbackUrl
      ? [...decoded.callbacks.allowedUrls, overlay.callbackUrl]
      : decoded.callbacks.allowedUrls,
    secret: overlay.callbackSecret,
  },
  catalog: decoded.catalog,
  engines: decoded.engines.map(
    (engine: EngineConfig): EngineConfig => ({
      ...overlayEngine(engine, overlay),
      modelAssets: decoded.assets,
      sdxlModels: engine.models.filter(
        (id: string): boolean =>
          decoded.models[id]?.family === ModelFamily.sdxl,
      ),
    }),
  ),
  limits: decoded.limits,
  modelSource: {
    assets: decoded.assets,
    directory: overlay.modelDirectory,
    downloads: assetDownloads(decoded.assets),
  },
  models: decoded.models,
  queue: decoded.queue,
  rateLimit: decoded.rateLimit,
  security: { apiKey: overlay.apiKey, auth: decoded.security.auth },
  server: { ...decoded.server, port: overlay.port ?? decoded.server.port },
  storage: decoded.storage,
});

export { mergeConfig };
