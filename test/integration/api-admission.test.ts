import { afterEach, describe, expect, test } from "bun:test";
import { HttpErrorCode } from "@app/core/http/http.constants";
import type { PublicErrorResponse } from "@app/core/http/http.types";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import {
  type ApiApp,
  AuthHeader,
  closeApiApps,
  openApiApp,
  warmCatalog,
} from "@test/fixtures/api-app.fixture";
import { JobRequestFixture } from "@test/fixtures/platform.fixture";
import { TestHttpMethod, TestRoute } from "@test/fixtures/test.constants";
import type { LightMyRequestResponse } from "fastify";

/** Applications opened by the running test. */
const OpenApps: ApiApp[] = [];

afterEach((): Promise<void> => closeApiApps(OpenApps));

describe("public job admission over the real runtime", (): void => {
  test("rejects a lora the model does not publish", async (): Promise<void> => {
    const app: NestFastifyApplication = await openApiApp(OpenApps);
    await warmCatalog(app);
    const response: LightMyRequestResponse = await app.inject({
      headers: AuthHeader,
      method: TestHttpMethod.post,
      payload: {
        ...JobRequestFixture,
        loras: [{ name: "never-installed", weight: 1 }],
      },
      url: TestRoute.jobCollection,
    });
    expect(response.statusCode).toBe(400);
    expect(response.json<PublicErrorResponse>().code).toBe(
      HttpErrorCode.invalidRequest,
    );
  });

  test("rejects a request naming a model no engine serves", async (): Promise<void> => {
    const app: NestFastifyApplication = await openApiApp(OpenApps);
    const response: LightMyRequestResponse = await app.inject({
      headers: AuthHeader,
      method: TestHttpMethod.post,
      payload: { ...JobRequestFixture, model: "unregistered-model" },
      url: TestRoute.jobCollection,
    });
    expect(response.statusCode).toBe(400);
    expect(response.json<PublicErrorResponse>().code).toBe(
      HttpErrorCode.invalidRequest,
    );
  });

  test("rejects a request exceeding the configured dimension budget", async (): Promise<void> => {
    const app: NestFastifyApplication = await openApiApp(OpenApps);
    const response: LightMyRequestResponse = await app.inject({
      headers: AuthHeader,
      method: TestHttpMethod.post,
      payload: { ...JobRequestFixture, height: 4096, width: 4096 },
      url: TestRoute.jobCollection,
    });
    expect(response.statusCode).toBe(422);
    expect(response.json<PublicErrorResponse>().code).toBe(
      HttpErrorCode.limitExceeded,
    );
  });

  test("rate limits admission once the window budget is spent", async (): Promise<void> => {
    const app: NestFastifyApplication = await openApiApp(OpenApps);
    const statuses: number[] = [];
    for (let attempt: number = 0; attempt < 12; attempt += 1) {
      const response: LightMyRequestResponse = await app.inject({
        headers: AuthHeader,
        method: TestHttpMethod.post,
        payload: JobRequestFixture,
        url: TestRoute.jobCollection,
      });
      statuses.push(response.statusCode);
    }
    expect(
      statuses.filter((status: number): boolean => status === 201),
    ).toHaveLength(10);
    const limited: number = statuses.filter(
      (status: number): boolean => status === 429,
    ).length;
    expect(limited).toBe(2);
  });
});
