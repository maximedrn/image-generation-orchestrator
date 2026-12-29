import { describe, expect, test } from "bun:test";
import { JobMode, JobStatus } from "@app/modules/jobs/job.constants";
import type { JobCreateRequest } from "@app/modules/jobs/job.types";
import {
  canTransitionJob,
  computeJobCost,
  jobMode,
  referencedImageIds,
} from "@app/modules/jobs/job.utils";
import {
  JobRequestFixture,
  TestIdentifier,
} from "@test/fixtures/platform.fixture";
import { TestControlStrength } from "@test/fixtures/test.constants";

describe("job utilities", (): void => {
  test("computes deterministic queue cost", (): void => {
    expect(computeJobCost(JobRequestFixture)).toBe(5_242_880);
  });

  // A hires pass samples again at the upscaled resolution, so leaving it out
  // would let a job whose real work is several times the limit through.
  test("charges the hires pass on top of the base pass", (): void => {
    const withHires: JobCreateRequest = {
      ...JobRequestFixture,
      hires: { scale: 2, steps: 10 },
    };
    // 512 × 512 × 20 plus 1024 × 1024 × 10, for one image.
    expect(computeJobCost(withHires)).toBe(5_242_880 + 10_485_760);
  });

  test("reuses the base step count when the hires pass declares none", (): void => {
    const withHires: JobCreateRequest = {
      ...JobRequestFixture,
      hires: { scale: 2 },
    };
    expect(computeJobCost(withHires)).toBe(5_242_880 + 20_971_520);
  });

  test("reads an absent mode as text-to-image", (): void => {
    expect(jobMode(JobRequestFixture)).toBe(JobMode.textToImage);
  });

  test("collects every referenced image once, in a stable order", (): void => {
    const request: JobCreateRequest = {
      ...JobRequestFixture,
      controlNets: [
        {
          image: { imageId: TestIdentifier.mask },
          model: TestIdentifier.controlNet,
          strength: TestControlStrength.standard,
        },
      ],
      image: { imageId: TestIdentifier.image },
      mask: { imageId: TestIdentifier.mask },
      mode: JobMode.inpaint,
      referenceImages: [{ imageId: TestIdentifier.image }],
    };
    expect(referencedImageIds(request)).toEqual([
      TestIdentifier.image,
      TestIdentifier.mask,
    ]);
  });

  test("collects nothing from a prompt-only request", (): void => {
    expect(referencedImageIds(JobRequestFixture)).toEqual([]);
  });

  test("accepts only state-machine transitions", (): void => {
    expect(canTransitionJob(JobStatus.queued, JobStatus.running)).toBe(true);
    expect(canTransitionJob(JobStatus.running, JobStatus.succeeded)).toBe(true);
    expect(canTransitionJob(JobStatus.succeeded, JobStatus.running)).toBe(
      false,
    );
  });
});
