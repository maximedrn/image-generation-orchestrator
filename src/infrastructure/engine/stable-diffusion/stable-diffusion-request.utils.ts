import { EngineNumeric } from "@app/infrastructure/engine/engine.constants";
import type {
  EngineGenerationRequest,
  EngineLoraBinding,
} from "@app/infrastructure/engine/engine.types";
import type {
  StableDiffusionControlGuide,
  StableDiffusionGuidance,
  StableDiffusionHires,
  StableDiffusionImageGenerationRequest,
  StableDiffusionLora,
  StableDiffusionSampleParams,
} from "@app/infrastructure/engine/stable-diffusion/stable-diffusion.types";
import { JobMode, OutputFormat } from "@app/modules/jobs/job.constants";
import type {
  JobControlNetSelection,
  JobControlNets,
  JobCreateRequest,
  JobHires,
  JobImageReference,
} from "@app/modules/jobs/job.types";
import { hiresScale } from "@app/modules/jobs/job.utils";
import { Option, Predicate } from "effect";

/**
 * Emits a native field only when the caller asked for it.
 *
 * An absent field and a field set to nothing are not the same to the engine:
 * the first keeps its own default, the second overrides it.
 *
 * @param {K} key - Native field name.
 * @param {V | undefined} value - Value the caller supplied, if any.
 * @returns {{ readonly [P in K]?: V }} Single-field patch, possibly empty.
 */
const nativeField = <K extends string, V>(
  key: K,
  value: V | undefined,
): { readonly [P in K]?: V } =>
  Option.match(Option.fromNullable(value), {
    onNone: (): { readonly [P in K]?: V } => ({}),
    onSome: (present: V): { readonly [P in K]?: V } =>
      ({ [key]: present }) as { readonly [P in K]?: V },
  });

/**
 * Resolves one image reference to the base64 payload the engine reads.
 *
 * @param {EngineGenerationRequest} generation - Resolved generation.
 * @param {JobImageReference | undefined} reference - Reference to resolve.
 * @returns {string | undefined} Base64 payload, or nothing when unreferenced.
 */
const resolveImage = (
  generation: EngineGenerationRequest,
  reference: JobImageReference | undefined,
): string | undefined =>
  Option.getOrUndefined(
    Option.fromNullable(reference).pipe(
      Option.flatMap(
        (present: JobImageReference): Option.Option<string> =>
          Option.fromNullable(generation.images[present.imageId]),
      ),
    ),
  );

/**
 * Maps the secondary guidance scales onto the native guidance object.
 *
 * @param {JobCreateRequest} job - Durable generation request.
 * @returns {StableDiffusionGuidance} Native guidance scales.
 */
const toNativeGuidance = (job: JobCreateRequest): StableDiffusionGuidance => ({
  ...nativeField("distilled_guidance", job.guidance?.distilled),
  ...nativeField("img_cfg", job.guidance?.image),
  txt_cfg: job.cfgScale,
});

/**
 * Maps sampler selection and sampling scalars onto the native parameters.
 *
 * @param {JobCreateRequest} job - Durable generation request.
 * @returns {StableDiffusionSampleParams} Native sampling parameters.
 */
const toNativeSampleParams = (
  job: JobCreateRequest,
): StableDiffusionSampleParams => ({
  ...nativeField("eta", job.eta),
  ...nativeField("sample_method", job.sampler),
  ...nativeField("scheduler", job.scheduler),
  guidance: toNativeGuidance(job),
  sample_steps: job.steps,
});

/**
 * Maps the optional hires pass, whose scale the platform always states.
 *
 * The multiplier decides the admission cost, so it is sent explicitly rather
 * than left to an engine default the platform did not charge for.
 *
 * @param {JobCreateRequest} job - Durable generation request.
 * @returns {{ readonly hires?: StableDiffusionHires }} Native hires patch.
 */
const toNativeHires = (
  job: JobCreateRequest,
): { readonly hires?: StableDiffusionHires } =>
  Option.match(Option.fromNullable(job.hires), {
    onNone: (): { readonly hires?: StableDiffusionHires } => ({}),
    onSome: (hires: JobHires): { readonly hires?: StableDiffusionHires } => ({
      hires: {
        ...nativeField("denoising_strength", hires.denoisingStrength),
        ...nativeField("steps", hires.steps),
        ...nativeField("upscaler", hires.upscaler),
        enabled: true,
        scale: hiresScale(hires),
      },
    }),
  });

/**
 * Maps the LoRA selection onto native entries, already resolved to paths.
 *
 * @param {EngineGenerationRequest} generation - Resolved generation.
 * @returns {{ readonly lora?: readonly StableDiffusionLora[] }} Native patch.
 */
const toNativeLoras = (
  generation: EngineGenerationRequest,
): { readonly lora?: readonly StableDiffusionLora[] } =>
  generation.loras.length === 0
    ? {}
    : {
        lora: generation.loras.map(
          (lora: EngineLoraBinding): StableDiffusionLora => ({
            multiplier: lora.weight,
            path: lora.path,
          }),
        ),
      };

/**
 * Maps the image inputs the conditioning mode requires.
 *
 * @param {EngineGenerationRequest} generation - Resolved generation.
 * @returns {Partial<StableDiffusionImageGenerationRequest>} Native patch.
 */
const toNativeConditioning = (
  generation: EngineGenerationRequest,
): Partial<StableDiffusionImageGenerationRequest> => {
  const { job } = generation;
  if (job.mode === JobMode.inpaint) {
    return {
      ...nativeField("init_image", resolveImage(generation, job.image)),
      ...nativeField("mask_image", resolveImage(generation, job.mask)),
      ...nativeField("strength", job.strength),
    };
  }
  return job.mode === JobMode.imageToImage
    ? {
        ...nativeField("init_image", resolveImage(generation, job.image)),
        ...nativeField("strength", job.strength),
      }
    : {};
};

/** Native fields carrying the resolved ControlNet guide or guides. */
interface NativeControlNet {
  readonly control_image?: string;
  readonly control_strength?: number;
  readonly controls?: readonly StableDiffusionControlGuide[];
}

/**
 * Pairs images and strengths in the caller's exact order.
 *
 * @param {EngineGenerationRequest} generation - Resolved generation.
 * @return {NativeControlNet} Single-control scalars or ordered named guides.
 */
const toNativeControlNet = (
  generation: EngineGenerationRequest,
): NativeControlNet => {
  const job: JobCreateRequest = generation.job;
  const controls: JobControlNets | undefined = job.controlNets;
  if (Predicate.isUndefined(controls)) {
    return {
      ...nativeField(
        "control_image",
        resolveImage(generation, job.controlNet?.image),
      ),
      ...nativeField("control_strength", job.controlNet?.strength),
    };
  }
  const guides: readonly StableDiffusionControlGuide[] = controls.flatMap(
    (guide: JobControlNetSelection): readonly StableDiffusionControlGuide[] => {
      const image: string | undefined = resolveImage(generation, guide.image);
      return Predicate.isNotUndefined(image)
        ? [
            {
              image,
              model: guide.model,
              ...(Predicate.isUndefined(guide.promptPriority)
                ? {}
                : { prompt_priority: guide.promptPriority }),
              strength: guide.strength,
            },
          ]
        : [];
    },
  );
  return { controls: guides };
};

/**
 * Maps the conditioning modifiers that combine with any mode.
 *
 * @param {EngineGenerationRequest} generation - Resolved generation.
 * @returns {Partial<StableDiffusionImageGenerationRequest>} Native patch.
 */
const toNativeModifiers = (
  generation: EngineGenerationRequest,
): Partial<StableDiffusionImageGenerationRequest> => {
  const { job } = generation;
  const references: readonly string[] = (job.referenceImages ?? []).flatMap(
    (reference: JobImageReference): readonly string[] =>
      Option.match(Option.fromNullable(resolveImage(generation, reference)), {
        onNone: (): readonly string[] => [],
        onSome: (payload: string): readonly string[] => [payload],
      }),
  );
  return {
    ...toNativeControlNet(generation),
    ...nativeField(
      "ip_adapter_image",
      resolveImage(generation, job.ipAdapter?.image),
    ),
    ...nativeField("ip_adapter_strength", job.ipAdapter?.strength),
    ...(references.length === 0 ? {} : { ref_images: references }),
    ...toNativeLoras(generation),
  };
};

/**
 * Converts one resolved platform generation to the native contract.
 *
 * @param {EngineGenerationRequest} generation - Generation with resolved refs.
 * @returns {StableDiffusionImageGenerationRequest} Native asynchronous request.
 */
const toStableDiffusionImageGenerationRequest = (
  generation: EngineGenerationRequest,
): StableDiffusionImageGenerationRequest => {
  const job: JobCreateRequest = generation.job;
  return {
    ...nativeField("clip_skip", job.clipSkip),
    ...toNativeConditioning(generation),
    ...toNativeModifiers(generation),
    ...toNativeHires(job),
    batch_count: job.count,
    height: job.height,
    negative_prompt: job.negativePrompt ?? "",
    output_format: job.outputFormat ?? OutputFormat.png,
    prompt: job.prompt,
    sample_params: toNativeSampleParams(job),
    seed: job.seed ?? EngineNumeric.defaultSeed,
    width: job.width,
  };
};

export {
  nativeField,
  resolveImage,
  toNativeConditioning,
  toNativeGuidance,
  toNativeHires,
  toNativeLoras,
  toNativeModifiers,
  toNativeSampleParams,
  toStableDiffusionImageGenerationRequest,
};
