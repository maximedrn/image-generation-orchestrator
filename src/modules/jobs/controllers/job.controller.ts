import { ClientIp } from "@app/core/http/client-ip.decorator";
import {
  HttpHeader,
  HttpParameter,
  HttpRoute,
} from "@app/core/http/http.constants";
import { HttpEffectService } from "@app/core/http/http-effect.service";
import { SchemaValidationPipe } from "@app/core/http/schema-validation.pipe";
import { BearerAuthGuard } from "@app/core/security/bearer-auth.guard";
import { principalDigest } from "@app/core/security/security.service";
import { requestHash } from "@app/modules/jobs/admission/job-hashing.helpers";
import { JobMessage } from "@app/modules/jobs/job.constants";
import type {
  JobServiceError,
  JobServiceShape,
} from "@app/modules/jobs/job.interface";
import { JobService } from "@app/modules/jobs/job.service";
import type {
  IdempotentRequest,
  JobCreateRequest,
  JobResponse,
} from "@app/modules/jobs/job.types";
import { JobCreateRequestSchema } from "@app/modules/jobs/request/job.schema";
import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import { Effect, Predicate } from "effect";

/** Public job HTTP adapter. Business logic remains inside Effect services. */
@Controller(HttpRoute.jobCollection)
@UseGuards(BearerAuthGuard)
class JobController {
  readonly #httpEffect: HttpEffectService;

  /**
   * Creates the job HTTP adapter.
   *
   * @param {HttpEffectService} httpEffect - Typed Effect/HTTP bridge.
   */
  constructor(httpEffect: HttpEffectService) {
    this.#httpEffect = httpEffect;
  }

  /**
   * Accepts one generation request into the durable queue.
   *
   * @param {JobCreateRequest} body - Request body decoded at the boundary.
   * @param {string} clientIp - Caller address used only for rate limiting.
   * @param {string | undefined} authorization - Credential, used only to name
   *   the caller the idempotency key belongs to.
   * @param {string | undefined} idempotencyKey - Caller's retry key, when sent.
   * @returns {Promise<JobResponse>} Newly queued job, or the one an identical
   *   earlier submission created.
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  create(
    @Body(
      new SchemaValidationPipe(
        JobCreateRequestSchema,
        JobMessage.invalidRequest,
      ),
    )
    body: JobCreateRequest,
    @ClientIp() clientIp: string,
    @Headers(HttpHeader.authorization) authorization?: string,
    @Headers(HttpHeader.idempotencyKey) idempotencyKey?: string,
  ): Promise<JobResponse> {
    // The hash is computed here, at the boundary, from the body as decoded.
    // Computing it deeper would mean hashing a value something else had
    // already had a chance to normalize, and two callers sending the same
    // request would then depend on that normalization being stable.
    const idempotency: IdempotentRequest | undefined = Predicate.isNullable(
      idempotencyKey,
    )
      ? undefined
      : {
          key: idempotencyKey,
          requestHash: requestHash(body),
          // Who is claiming the key, so one caller's choice of string cannot
          // answer another caller's submission.
          scope: principalDigest(authorization),
        };
    return this.#httpEffect.run(
      Effect.flatMap(
        JobService,
        (
          service: JobServiceShape,
        ): Effect.Effect<JobResponse, JobServiceError> =>
          service.submit(body, clientIp, idempotency),
      ),
    );
  }

  /**
   * Returns one durable job and available result URLs.
   *
   * @param {string} id - Job identifier.
   * @returns {Promise<JobResponse>} Current job state.
   */
  @Get(HttpRoute.jobId)
  get(@Param(HttpParameter.jobId) id: string): Promise<JobResponse> {
    return this.#httpEffect.run(
      Effect.flatMap(
        JobService,
        (
          service: JobServiceShape,
        ): Effect.Effect<JobResponse, JobServiceError> => service.get(id),
      ),
    );
  }

  /**
   * Cancels a queued job or durably requests cancellation of a running job.
   *
   * @param {string} id - Job identifier.
   * @returns {Promise<JobResponse>} Updated durable job state.
   */
  @Delete(HttpRoute.jobId)
  @HttpCode(HttpStatus.ACCEPTED)
  cancel(@Param(HttpParameter.jobId) id: string): Promise<JobResponse> {
    return this.#httpEffect.run(
      Effect.flatMap(
        JobService,
        (
          service: JobServiceShape,
        ): Effect.Effect<JobResponse, JobServiceError> => service.cancel(id),
      ),
    );
  }
}

export { JobController };
