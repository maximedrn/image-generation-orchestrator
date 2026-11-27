import { HttpParameter } from "@app/core/http/http.constants";
import {
  DocsMediaType,
  DocsOperation,
  DocsOperationId,
  DocsParameter,
  DocsRequestBody,
  DocsResponse,
  DocsSchemaName,
  DocsStatus,
  DocsSummary,
  DocsTag,
} from "@app/modules/docs/docs.constants";
import {
  BinarySchema,
  errorResponse,
  jsonContent,
  jsonResponse,
  ProtectedResponses,
} from "@app/modules/docs/docs.helpers";
import type {
  OpenApiOperation,
  OpenApiParameter,
} from "@app/modules/docs/docs.types";

/** Job identifier path parameter. */
const JobIdParameter: OpenApiParameter = {
  description: DocsParameter.jobId,
  in: "path",
  name: HttpParameter.jobId,
  required: true,
  schema: { type: "string" },
};

/** Result index path parameter. */
const ResultIndexParameter: OpenApiParameter = {
  description: DocsParameter.resultIndex,
  in: "path",
  name: HttpParameter.resultIndex,
  required: true,
  schema: { minimum: 0, type: "integer" },
};

/** Operations the document publishes, before schemas are attached. */
const createJobOperation: OpenApiOperation = {
  description: DocsOperation.createJob,
  operationId: DocsOperationId.createJob,
  requestBody: {
    content: jsonContent(DocsSchemaName.jobCreateRequest),
    required: true,
  },
  responses: {
    ...ProtectedResponses,
    [DocsStatus.badRequest]: errorResponse(DocsResponse.badRequest),
    [DocsStatus.created]: jsonResponse(
      DocsResponse.created,
      DocsSchemaName.job,
    ),
    [DocsStatus.serviceUnavailable]: errorResponse(
      DocsResponse.serviceUnavailable,
    ),
  },
  summary: DocsSummary.createJob,
  tags: [DocsTag.jobs],
};

/** Job read operation. */
const getJobOperation: OpenApiOperation = {
  description: DocsOperation.getJob,
  operationId: DocsOperationId.getJob,
  parameters: [JobIdParameter],
  responses: {
    ...ProtectedResponses,
    [DocsStatus.notFound]: errorResponse(DocsResponse.notFound),
    [DocsStatus.ok]: jsonResponse(DocsResponse.job, DocsSchemaName.job),
  },
  summary: DocsSummary.getJob,
  tags: [DocsTag.jobs],
};

/** Job cancellation operation. */
const cancelJobOperation: OpenApiOperation = {
  description: DocsOperation.cancelJob,
  operationId: DocsOperationId.cancelJob,
  parameters: [JobIdParameter],
  responses: {
    ...ProtectedResponses,
    [DocsStatus.accepted]: jsonResponse(
      DocsResponse.accepted,
      DocsSchemaName.job,
    ),
    [DocsStatus.conflict]: errorResponse(DocsResponse.conflict),
    [DocsStatus.notFound]: errorResponse(DocsResponse.notFound),
  },
  summary: DocsSummary.cancelJob,
  tags: [DocsTag.jobs],
};

/** Result download operation. */
const getResultOperation: OpenApiOperation = {
  description: DocsOperation.getResult,
  operationId: DocsOperationId.getResult,
  parameters: [JobIdParameter, ResultIndexParameter],
  responses: {
    ...ProtectedResponses,
    [DocsStatus.badRequest]: errorResponse(DocsResponse.badRequest),
    [DocsStatus.notFound]: errorResponse(DocsResponse.notFound),
    [DocsStatus.ok]: {
      content: { [DocsMediaType.imageAny]: { schema: BinarySchema } },
      description: DocsResponse.result,
    },
    [DocsStatus.serviceUnavailable]: errorResponse(
      DocsResponse.serviceUnavailable,
    ),
  },
  summary: DocsSummary.getResult,
  tags: [DocsTag.jobs],
};

/** Image upload operation, whose body is bytes rather than JSON. */
const uploadImageOperation: OpenApiOperation = {
  description: DocsOperation.uploadImage,
  operationId: DocsOperationId.uploadImage,
  requestBody: {
    content: {
      [DocsMediaType.jpeg]: { schema: BinarySchema },
      [DocsMediaType.png]: { schema: BinarySchema },
      [DocsMediaType.webp]: { schema: BinarySchema },
    },
    description: DocsRequestBody.uploadImage,
    required: true,
  },
  responses: {
    ...ProtectedResponses,
    [DocsStatus.badRequest]: errorResponse(DocsResponse.unreadableImage),
    [DocsStatus.created]: jsonResponse(
      DocsResponse.imageCreated,
      DocsSchemaName.inputImage,
    ),
    [DocsStatus.serviceUnavailable]: errorResponse(
      DocsResponse.serviceUnavailable,
    ),
  },
  summary: DocsSummary.uploadImage,
  tags: [DocsTag.images],
};

/** Model catalog operation. */
const listModelsOperation: OpenApiOperation = {
  description: DocsOperation.listModels,
  operationId: DocsOperationId.listModels,
  responses: {
    ...ProtectedResponses,
    [DocsStatus.ok]: jsonResponse(
      DocsResponse.modelList,
      DocsSchemaName.modelList,
    ),
  },
  summary: DocsSummary.listModels,
  tags: [DocsTag.models],
};

/** Engine registry operation. */
const listEnginesOperation: OpenApiOperation = {
  description: DocsOperation.listEngines,
  operationId: DocsOperationId.listEngines,
  responses: {
    ...ProtectedResponses,
    [DocsStatus.ok]: jsonResponse(
      DocsResponse.engineList,
      DocsSchemaName.engineList,
    ),
  },
  summary: DocsSummary.listEngines,
  tags: [DocsTag.engines],
};

/** Metrics operation. */
const metricsOperation: OpenApiOperation = {
  description: DocsOperation.metrics,
  operationId: DocsOperationId.metrics,
  responses: {
    ...ProtectedResponses,
    [DocsStatus.ok]: jsonResponse(DocsResponse.metrics, DocsSchemaName.metrics),
  },
  summary: DocsSummary.metrics,
  tags: [DocsTag.metrics],
};

/** Liveness operation, reachable without credentials. */
const healthLiveOperation: OpenApiOperation = {
  description: DocsOperation.healthLive,
  operationId: DocsOperationId.healthLive,
  responses: {
    [DocsStatus.ok]: jsonResponse(
      DocsResponse.healthLive,
      DocsSchemaName.healthLive,
    ),
  },
  security: [],
  summary: DocsSummary.healthLive,
  tags: [DocsTag.health],
};

/** Authenticated dependency readiness operation. */
const healthReadyOperation: OpenApiOperation = {
  description: DocsOperation.healthReady,
  operationId: DocsOperationId.healthReady,
  responses: {
    [DocsStatus.ok]: jsonResponse(
      DocsResponse.healthReady,
      DocsSchemaName.healthReady,
    ),
    [DocsStatus.serviceUnavailable]: errorResponse(
      DocsResponse.serviceUnavailable,
    ),
    [DocsStatus.unauthorized]: errorResponse(DocsResponse.unauthorized),
  },
  summary: DocsSummary.healthReady,
  tags: [DocsTag.health],
};

export {
  cancelJobOperation,
  createJobOperation,
  getJobOperation,
  getResultOperation,
  healthLiveOperation,
  healthReadyOperation,
  JobIdParameter,
  listEnginesOperation,
  listModelsOperation,
  metricsOperation,
  ResultIndexParameter,
  uploadImageOperation,
};
