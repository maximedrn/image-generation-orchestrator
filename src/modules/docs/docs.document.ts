import { HttpParameter, HttpSegment } from "@app/core/http/http.constants";
import {
  DocsInfo,
  DocsOperation,
  DocsSchemaName,
  DocsSecurityScheme,
  DocsTag,
  DocsTagDescription,
  OpenApiVersion,
} from "@app/modules/docs/docs.constants";
import {
  componentSchema,
  definitions,
  path,
  templated,
} from "@app/modules/docs/docs.helpers";
import {
  cancelJobOperation,
  createJobOperation,
  getJobOperation,
  getResultOperation,
  healthLiveOperation,
  healthReadyOperation,
  listEnginesOperation,
  listModelsOperation,
  metricsOperation,
  uploadImageOperation,
} from "@app/modules/docs/docs.operations";
import {
  EngineListSchema,
  HealthLiveResponseSchema,
  HealthReadyResponseSchema,
  InputImageResponseSchema,
  JobResponseSchema,
  MetricsResponseSchema,
  ModelListSchema,
  PublicErrorResponseSchema,
} from "@app/modules/docs/docs.schema";
import type {
  OpenApiDocument,
  OpenApiSchema,
} from "@app/modules/docs/docs.types";
import { JobCreateRequestSchema } from "@app/modules/jobs/request/job.schema";

/**
 * Named component schemas, generated before the shared definitions are read.
 *
 * Evaluating this object is what fills `definitions`, so it must be built
 * before the components section spreads them.
 */
const namedSchemas: { readonly [name: string]: OpenApiSchema } = {
  [DocsSchemaName.engineList]: componentSchema(EngineListSchema.ast),
  [DocsSchemaName.error]: componentSchema(PublicErrorResponseSchema.ast),
  [DocsSchemaName.healthLive]: componentSchema(HealthLiveResponseSchema.ast),
  [DocsSchemaName.healthReady]: componentSchema(HealthReadyResponseSchema.ast),
  [DocsSchemaName.inputImage]: componentSchema(InputImageResponseSchema.ast),
  [DocsSchemaName.job]: componentSchema(JobResponseSchema.ast),
  [DocsSchemaName.jobCreateRequest]: componentSchema(
    JobCreateRequestSchema.ast,
  ),
  [DocsSchemaName.metrics]: componentSchema(MetricsResponseSchema.ast),
  [DocsSchemaName.modelList]: componentSchema(ModelListSchema.ast),
};

/** Complete document describing every public route. */
const OpenApiDocumentation: OpenApiDocument = {
  components: {
    schemas: { ...definitions, ...namedSchemas },
    securitySchemes: {
      [DocsSecurityScheme.name]: {
        bearerFormat: DocsSecurityScheme.bearerFormat,
        description: DocsOperation.authentication,
        scheme: DocsSecurityScheme.scheme,
        type: DocsSecurityScheme.type,
      },
    },
  },
  info: DocsInfo,
  openapi: OpenApiVersion,
  paths: {
    [path(HttpSegment.apiVersion, HttpSegment.engines)]: {
      get: listEnginesOperation,
    },
    [path(HttpSegment.apiVersion, HttpSegment.images)]: {
      post: uploadImageOperation,
    },
    [path(HttpSegment.apiVersion, HttpSegment.jobs)]: {
      post: createJobOperation,
    },
    [path(
      HttpSegment.apiVersion,
      HttpSegment.jobs,
      templated(HttpParameter.jobId),
    )]: { delete: cancelJobOperation, get: getJobOperation },
    [path(
      HttpSegment.apiVersion,
      HttpSegment.jobs,
      templated(HttpParameter.jobId),
      HttpSegment.results,
      templated(HttpParameter.resultIndex),
    )]: { get: getResultOperation },
    [path(HttpSegment.apiVersion, HttpSegment.metrics)]: {
      get: metricsOperation,
    },
    [path(HttpSegment.apiVersion, HttpSegment.models)]: {
      get: listModelsOperation,
    },
    [path(HttpSegment.health, HttpSegment.live)]: { get: healthLiveOperation },
    [path(HttpSegment.health, HttpSegment.ready)]: {
      get: healthReadyOperation,
    },
  },
  security: [{ [DocsSecurityScheme.name]: [] }],
  tags: [
    { description: DocsTagDescription.engines, name: DocsTag.engines },
    { description: DocsTagDescription.health, name: DocsTag.health },
    { description: DocsTagDescription.images, name: DocsTag.images },
    { description: DocsTagDescription.jobs, name: DocsTag.jobs },
    { description: DocsTagDescription.metrics, name: DocsTag.metrics },
    { description: DocsTagDescription.models, name: DocsTag.models },
  ],
};

export { OpenApiDocumentation };
