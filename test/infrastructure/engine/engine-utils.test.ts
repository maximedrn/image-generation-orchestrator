import { describe, expect, test } from "bun:test";
import { EngineFeature } from "@app/infrastructure/engine/engine.constants";
import type { EngineCapabilities } from "@app/infrastructure/engine/engine.types";
import { toStableDiffusionImageGenerationRequest } from "@app/infrastructure/engine/stable-diffusion/mapping/request.mapping";
import { toEngineCapabilities } from "@app/infrastructure/engine/stable-diffusion/mapping/response.mapping";
import {
  StableDiffusionFeature,
  StableDiffusionJobKind,
} from "@app/infrastructure/engine/stable-diffusion/protocol/native.constants";
import type {
  StableDiffusionCapabilities,
  StableDiffusionImageGenerationRequest,
} from "@app/infrastructure/engine/stable-diffusion/protocol/native.types";
import { OutputFormat } from "@app/modules/jobs/job.constants";
import { createGenerationFixture } from "@test/fixtures/engine.fixture";
import {
  JobRequestFixture,
  TestIdentifier,
} from "@test/fixtures/platform.fixture";

describe("stable-diffusion.cpp request adapter", (): void => {
  test("maps the platform contract to the native async API", (): void => {
    const request: StableDiffusionImageGenerationRequest =
      toStableDiffusionImageGenerationRequest(createGenerationFixture());
    expect(request.prompt).toBe(JobRequestFixture.prompt);
    expect(request.batch_count).toBe(JobRequestFixture.count);
    expect(request.sample_params.sample_steps).toBe(JobRequestFixture.steps);
    expect(request.sample_params.guidance.txt_cfg).toBe(
      JobRequestFixture.cfgScale,
    );
  });

  test("uses mode-aware native output formats", (): void => {
    const nativeCapabilities: StableDiffusionCapabilities = {
      output_formats_by_mode: {
        [StableDiffusionJobKind.imageGeneration]: [
          OutputFormat.png,
          OutputFormat.webp,
          "unsupported-native-format",
        ],
      },
      supported_modes: [StableDiffusionJobKind.imageGeneration],
    };

    const capabilities: EngineCapabilities =
      toEngineCapabilities(nativeCapabilities);

    expect(capabilities.supportsImageGeneration).toBe(true);
    expect(capabilities.outputFormats).toEqual([
      OutputFormat.png,
      OutputFormat.webp,
    ]);
  });

  // The native payload is a map of flag name to whether this build was
  // launched with it, confirmed against a real engine -- not a list of the
  // enabled ones. The engine names each flag after the request field it
  // unlocks; one this build was not launched with, and one the platform does
  // not expose, are both dropped rather than published as selectable.
  test("translates the native feature flags it recognises and was launched with", (): void => {
    const nativeCapabilities: StableDiffusionCapabilities = {
      control_net_models: [TestIdentifier.controlNet],
      features_by_mode: {
        [StableDiffusionJobKind.imageGeneration]: {
          [StableDiffusionFeature.controlImages]: true,
          [StableDiffusionFeature.initImage]: true,
          [StableDiffusionFeature.maskImage]: true,
          [StableDiffusionFeature.lora]: true,
          [StableDiffusionFeature.ipAdapterImage]: false,
          cancel_generating: true,
        },
      },
      output_formats_by_mode: {},
      supported_modes: [StableDiffusionJobKind.imageGeneration],
    };

    const capabilities: EngineCapabilities =
      toEngineCapabilities(nativeCapabilities);

    expect(capabilities.features).toEqual([
      EngineFeature.multiControlNet,
      EngineFeature.imageToImage,
      EngineFeature.inpaint,
      EngineFeature.lora,
    ]);
  });

  test("publishes the loras and upscalers the engine discovered", (): void => {
    const nativeCapabilities: StableDiffusionCapabilities = {
      loras: [{ name: "detail-tweaker", path: "loras/detail.safetensors" }],
      output_formats_by_mode: {},
      samplers: ["euler_a"],
      schedulers: ["karras"],
      supported_modes: [StableDiffusionJobKind.imageGeneration],
      upscalers: [{ name: "realesrgan" }],
    };

    const capabilities: EngineCapabilities =
      toEngineCapabilities(nativeCapabilities);

    expect(capabilities.loras).toEqual([
      { name: "detail-tweaker", path: "loras/detail.safetensors" },
    ]);
    expect(capabilities.upscalers).toEqual(["realesrgan"]);
    expect(capabilities.samplers).toEqual(["euler_a"]);
    expect(capabilities.schedulers).toEqual(["karras"]);
  });

  // An engine built before these fields existed still has to pass readiness.
  test("treats every absent capability list as empty", (): void => {
    const capabilities: EngineCapabilities = toEngineCapabilities({
      output_formats_by_mode: {},
      supported_modes: [],
    });
    expect(capabilities.supportsImageGeneration).toBe(false);
    expect(capabilities.features).toEqual([]);
    expect(capabilities.loras).toEqual([]);
    expect(capabilities.upscalers).toEqual([]);
  });
});
