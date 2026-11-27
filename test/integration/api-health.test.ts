import { afterEach, describe, expect, test } from "bun:test";
import { HttpErrorCode } from "@app/core/http/http.constants";
import type {
  HealthLiveResponse,
  HealthReadyResponse,
  PublicErrorResponse,
} from "@app/core/http/http.types";
import { HealthStatus } from "@app/modules/health/health.constants";
import { HttpStatus } from "@nestjs/common";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import {
  type ApiApp,
  AuthHeader,
  closeApiApps,
  openApiApp,
} from "@test/fixtures/api-app.fixture";
import { TestHttpMethod, TestRoute } from "@test/fixtures/test.constants";
import type { LightMyRequestResponse } from "fastify";

/** Applications opened by the running test. */
const OpenApps: ApiApp[] = [];

afterEach((): Promise<void> => closeApiApps(OpenApps));

describe("health endpoints over the real runtime", (): void => {
  test("requires credentials for readiness", async (): Promise<void> => {
    const app: NestFastifyApplication = await openApiApp(OpenApps);
    const response: LightMyRequestResponse = await app.inject({
      method: TestHttpMethod.get,
      url: TestRoute.healthReady,
    });
    expect(response.statusCode).toBe(HttpStatus.UNAUTHORIZED);
  });

  test("reports liveness without touching any dependency", async (): Promise<void> => {
    const app: NestFastifyApplication = await openApiApp(OpenApps);
    const response: LightMyRequestResponse = await app.inject({
      method: TestHttpMethod.get,
      url: TestRoute.healthLive,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json<HealthLiveResponse>()).toEqual({
      status: HealthStatus.live,
    });
  });

  test("reports readiness once an engine advertises image generation", async (): Promise<void> => {
    const app: NestFastifyApplication = await openApiApp(OpenApps);
    const response: LightMyRequestResponse = await app.inject({
      headers: AuthHeader,
      method: TestHttpMethod.get,
      url: TestRoute.healthReady,
    });
    expect(response.statusCode).toBe(200);
    const body: HealthReadyResponse = response.json<HealthReadyResponse>();
    expect(body.status).toBe(HealthStatus.ready);
    expect(body.enginesAvailable).toBe(1);
  });

  test("refuses readiness when no engine can generate images", async (): Promise<void> => {
    const app: NestFastifyApplication = await openApiApp(OpenApps, {
      engine: { supportsImageGeneration: false },
    });
    const response: LightMyRequestResponse = await app.inject({
      headers: AuthHeader,
      method: TestHttpMethod.get,
      url: TestRoute.healthReady,
    });
    expect(response.statusCode).toBe(503);
    expect(response.json<PublicErrorResponse>().code).toBe(
      HttpErrorCode.engineUnavailable,
    );
  });

  test("returns an unavailable status when an engine probe hangs", async (): Promise<void> => {
    const app: NestFastifyApplication = await openApiApp(OpenApps, {
      engine: { capabilitiesHang: true },
    });
    const response: LightMyRequestResponse = await app.inject({
      headers: AuthHeader,
      method: TestHttpMethod.get,
      url: TestRoute.healthReady,
    });
    expect(response.statusCode).toBe(HttpStatus.SERVICE_UNAVAILABLE);
  });
});
