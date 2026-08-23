import { describe, expect, test } from "bun:test";
import type { EngineGenerationRequest } from "@app/infrastructure/engine/engine.types";
import type { StableDiffusionImageGenerationRequest } from "@app/infrastructure/engine/stable-diffusion/stable-diffusion.types";
import { toStableDiffusionImageGenerationRequest } from "@app/infrastructure/engine/stable-diffusion/stable-diffusion-request.utils";
import { JobDefault, JobMode } from "@app/modules/jobs/job.constants";
import { createGenerationFixture } from "@test/fixtures/engine.fixture";
import {
  JobRequestFixture,
  TestIdentifier,
} from "@test/fixtures/platform.fixture";
import { TestImagePayload } from "@test/fixtures/test.constants";

/** Payloads the resolved generation carries for each referenced image. */
const ResolvedImages: Readonly<Record<string, string>> = {
  [TestIdentifier.image]: TestImagePayload.hello,
  [TestIdentifier.mask]: TestImagePayload.short,
};

describe("native conditioning mapping", (): void => {
  test("omits every image field for a text-to-image request", (): void => {
    const native: StableDiffusionImageGenerationRequest =
      toStableDiffusionImageGenerationRequest(createGenerationFixture());
    // An absent field keeps the engine default; an empty one overrides it.
    expect("init_image" in native).toBe(false);
    expect("mask_image" in native).toBe(false);
    expect("strength" in native).toBe(false);
    expect("lora" in native).toBe(false);
    expect("hires" in native).toBe(false);
  });

  test("sends the init image and strength for image-to-image", (): void => {
    const generation: EngineGenerationRequest = createGenerationFixture(
      {
        ...JobRequestFixture,
        image: { imageId: TestIdentifier.image },
        mode: JobMode.imageToImage,
        strength: 0.65,
      },
      { images: ResolvedImages },
    );
    const native: StableDiffusionImageGenerationRequest =
      toStableDiffusionImageGenerationRequest(generation);
    expect(native.init_image).toBe(TestImagePayload.hello);
    expect(native.strength).toBe(0.65);
    expect("mask_image" in native).toBe(false);
  });

  test("sends both the init image and the mask for inpainting", (): void => {
    const generation: EngineGenerationRequest = createGenerationFixture(
      {
        ...JobRequestFixture,
        image: { imageId: TestIdentifier.image },
        mask: { imageId: TestIdentifier.mask },
        mode: JobMode.inpaint,
      },
      { images: ResolvedImages },
    );
    const native: StableDiffusionImageGenerationRequest =
      toStableDiffusionImageGenerationRequest(generation);
    expect(native.init_image).toBe(TestImagePayload.hello);
    expect(native.mask_image).toBe(TestImagePayload.short);
  });

  // The modifiers are orthogonal to the mode: this is the combination the
  // request union exists to make expressible in one call.
  test("combines image-to-image with control net, loras and hires", (): void => {
    const generation: EngineGenerationRequest = createGenerationFixture(
      {
        ...JobRequestFixture,
        clipSkip: 2,
        controlNet: {
          image: { imageId: TestIdentifier.mask },
          strength: 0.9,
        },
        guidance: { distilled: 3.5, image: 1.5 },
        hires: { denoisingStrength: 0.4, steps: 15 },
        image: { imageId: TestIdentifier.image },
        mode: JobMode.imageToImage,
        sampler: "euler_a",
        scheduler: "karras",
      },
      {
        images: ResolvedImages,
        loras: [{ path: "loras/detail.safetensors", weight: 0.8 }],
      },
    );
    const native: StableDiffusionImageGenerationRequest =
      toStableDiffusionImageGenerationRequest(generation);
    expect(native.init_image).toBe(TestImagePayload.hello);
    expect(native.control_image).toBe(TestImagePayload.short);
    expect(native.control_strength).toBe(0.9);
    expect(native.clip_skip).toBe(2);
    expect(native.lora).toEqual([
      { multiplier: 0.8, path: "loras/detail.safetensors" },
    ]);
    expect(native.sample_params.sample_method).toBe("euler_a");
    expect(native.sample_params.scheduler).toBe("karras");
    expect(native.sample_params.guidance.img_cfg).toBe(1.5);
    expect(native.sample_params.guidance.distilled_guidance).toBe(3.5);
    // The multiplier is always stated: it is what admission charged for.
    expect(native.hires).toEqual({
      denoising_strength: 0.4,
      enabled: true,
      scale: JobDefault.hiresScale,
      steps: 15,
    });
  });

  test("maps reference images and the ip adapter through their payloads", (): void => {
    const generation: EngineGenerationRequest = createGenerationFixture(
      {
        ...JobRequestFixture,
        ipAdapter: { image: { imageId: TestIdentifier.image }, strength: 0.7 },
        referenceImages: [{ imageId: TestIdentifier.mask }],
      },
      { images: ResolvedImages },
    );
    const native: StableDiffusionImageGenerationRequest =
      toStableDiffusionImageGenerationRequest(generation);
    expect(native.ip_adapter_image).toBe(TestImagePayload.hello);
    expect(native.ip_adapter_strength).toBe(0.7);
    expect(native.ref_images).toEqual([TestImagePayload.short]);
  });
});
