import { JobMode } from "@app/modules/jobs/job.constants";
import type {
  InpaintRequest,
  JobControlNets,
} from "@app/modules/jobs/job.types";
import { JobRequestFixture } from "@test/fixtures/platform.fixture";

/** Input guides, including one model used again with a different image. */
const Guide = {
  depth: { image: { imageId: "depth" }, model: "depth", strength: 0.3 },
  edge: { image: { imageId: "edge" }, model: "softedge", strength: 0.4 },
  pose: { image: { imageId: "pose" }, model: "openpose", strength: 0.6 },
} as const;

/** Caller order deliberately differs from the engine catalog order. */
const Guides: JobControlNets = [
  { ...Guide.depth, promptPriority: true },
  { ...Guide.pose, promptPriority: false },
  Guide.edge,
];

/** Trusted model IDs the fixture engine has registered. */
const Registered = ["softedge", "depth", "openpose"] as const;

/** Nonidentical guide sets expose accidental cross-family registrations. */
const MixedCatalog = {
  assets: ["depth", "openpose-sdxl", "depth-sdxl", "tile", "tile-sdxl-mix"],
  mixed: ["tile"],
  sd1: ["depth", "tile"],
  sdxl: ["openpose", "depth"],
} as const;

/** Existing inpaint workflow using reduced denoising. */
const BaseRequest: InpaintRequest = {
  ...JobRequestFixture,
  image: { imageId: "source" },
  mask: { imageId: "mask" },
  mode: JobMode.inpaint,
  strength: 0.55,
} as const;

/** One request applying every guide. */
const MultiRequest: InpaintRequest = { ...BaseRequest, controlNets: Guides };

/** Paths and recipe IDs as the native server expects them. */
const NativeModel = {
  checkpoint: "checkpoints/default.safetensors",
  invalidGuide: "guides/pose.gguf",
  mixedCheckpoint: "checkpoints/default.gguf",
  mixedControl: "controlnet/depth-sdxl-mix.gguf",
  mixedSuffix: "-sdxl-mix",
  sd1Control: "controlnet/depth.safetensors",
  sd1Recipe: "sd1-controlnet",
  sdxlControl: "controlnet/depth-sdxl.safetensors",
  sdxlPlain: "sdxl-inpainting",
  sdxlRecipe: "sdxl-controlnet",
  suffix: "-sdxl",
} as const;

/** Staged weights without remote download URLs. */
const MixedAssets = {
  checkpoints: {
    default: {
      file: NativeModel.mixedCheckpoint,
      sha256:
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    },
  },
  controlnets: {
    "depth-sdxl-mix": {
      file: "controlnets/depth-sdxl-mix.gguf",
      sha256:
        "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    },
  },
  guides: {},
} as const;

/** The same public request must select the matching checkpoint and controls. */
const SdxlCases = {
  fp16: {
    checkpoint: NativeModel.checkpoint,
    control: NativeModel.sdxlControl,
    overrides: {},
    suffix: NativeModel.suffix,
  },
  mixed: {
    checkpoint: NativeModel.mixedCheckpoint,
    control: NativeModel.mixedControl,
    overrides: { modelAssets: MixedAssets },
    suffix: NativeModel.mixedSuffix,
  },
} as const;

/** Expected asset selection for one SDXL precision. */
type SdxlCase = (typeof SdxlCases)[keyof typeof SdxlCases];

/** Input assets resolved by the dispatcher. */
const Images: Readonly<Record<string, string>> = {
  depth: "depth-payload",
  edge: "edge-payload",
  mask: "mask-payload",
  pose: "pose-payload",
  source: "init-payload",
} as const;

/** Request positions and invalid input used in the checks. */
const TestValue = {
  controlsKey: "controls",
  invalidStrength: 2,
  lastSubmission: -1,
  multiSubmission: 0,
  port: 0,
  restrictedBytes: 8,
  restrictedPixels: 262_144,
  submissions: 1,
} as const;

export type { SdxlCase };
export {
  BaseRequest,
  Guide,
  Guides,
  Images,
  MixedAssets,
  MixedCatalog,
  MultiRequest,
  NativeModel,
  Registered,
  SdxlCases,
  TestValue,
};
