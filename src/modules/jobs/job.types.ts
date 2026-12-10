import type {
  AdmissionKind,
  JobMode,
  JobStatus,
  OutputFormat,
} from "@app/modules/jobs/job.constants";

/** Persistent state machine status for one generation job. */
type JobStatusValue = (typeof JobStatus)[keyof typeof JobStatus];

/** Conditioning mode a request asks for. */
type JobModeValue = (typeof JobMode)[keyof typeof JobMode];

/** Output image format supported by the public contract. */
type OutputFormatValue = (typeof OutputFormat)[keyof typeof OutputFormat];

/** Reference to one image previously uploaded to the platform. */
interface JobImageReference {
  readonly imageId: string;
}

/** One LoRA the caller selects by its catalog name. */
interface JobLoraSelection {
  readonly name: string;
  readonly weight: number;
}

/** Classifier-free guidance scales beyond the primary prompt scale. */
interface JobGuidance {
  readonly distilled?: number;
  readonly image?: number;
}

/** Spatial conditioning applied through a ControlNet the engine has loaded. */
interface JobControlNet {
  readonly image: JobImageReference;
  readonly strength?: number;
}

/** One model slot with an uploaded guide and conditioning strength. */
interface JobControlNetSelection {
  readonly image: JobImageReference;
  readonly model: string;
  readonly promptPriority?: boolean;
  readonly strength: number;
}

/** Ordered guide list with at least one entry. */
type JobControlNets = readonly [
  JobControlNetSelection,
  ...JobControlNetSelection[],
];

/** Style conditioning applied through an IP-Adapter the engine has loaded. */
interface JobIpAdapter {
  readonly image: JobImageReference;
  readonly strength?: number;
}

/** Second sampling pass run at a larger resolution. */
interface JobHires {
  readonly denoisingStrength?: number;
  readonly scale?: number;
  readonly steps?: number;
  readonly upscaler?: string;
}

/**
 * Everything a request may carry whatever its mode.
 *
 * Nothing here discriminates: each field is an optional modifier, so a caller
 * combines ControlNet, LoRAs and hires with any conditioning mode.
 */
interface JobCommonRequest {
  readonly callbackUrl?: string;
  readonly cfgScale: number;
  readonly clipSkip?: number;
  readonly controlNet?: JobControlNet;
  readonly controlNets?: JobControlNets;
  readonly count: number;
  readonly eta?: number;
  readonly guidance?: JobGuidance;
  readonly height: number;
  readonly hires?: JobHires;
  readonly ipAdapter?: JobIpAdapter;
  readonly loras?: readonly JobLoraSelection[];
  readonly model: string;
  readonly negativePrompt?: string;
  readonly outputFormat?: OutputFormatValue;
  readonly prompt: string;
  readonly referenceImages?: readonly JobImageReference[];
  readonly sampler?: string;
  readonly scheduler?: string;
  readonly seed?: number;
  readonly steps: number;
  readonly width: number;
}

/**
 * Generation conditioned on the prompt alone.
 *
 * `mode` is optional here and nowhere else: it makes every request body written
 * against the previous contract, and every request already persisted in the
 * queue, decode unchanged as this member.
 */
interface TextToImageRequest extends JobCommonRequest {
  readonly mode?: typeof JobMode.textToImage;
}

/** Generation conditioned on an existing image. */
interface ImageToImageRequest extends JobCommonRequest {
  readonly image: JobImageReference;
  readonly mode: typeof JobMode.imageToImage;
  readonly strength?: number;
}

/** Generation that repaints only the masked region of an existing image. */
interface InpaintRequest extends JobCommonRequest {
  readonly image: JobImageReference;
  readonly mask: JobImageReference;
  readonly mode: typeof JobMode.inpaint;
  readonly strength?: number;
}

/** Public image-generation request accepted by the platform. */
type JobCreateRequest =
  | ImageToImageRequest
  | InpaintRequest
  | TextToImageRequest;

/** Sampling progress of a running job, as the engine reports it. */
interface JobProgress {
  readonly completed: number;
  readonly total: number;
}

/** Durable representation of one accepted job. */
interface Job {
  readonly attempt: number;
  readonly cancelRequested: boolean;
  readonly cost: number;
  readonly createdAt: string;
  readonly engineId?: string;
  readonly errorCode?: string;
  readonly errorMessage?: string;
  readonly id: string;
  readonly leaseUntil?: string;
  readonly progressSequence: number;
  readonly progressStep?: number;
  readonly progressSteps?: number;
  readonly remoteJobId?: string;
  readonly request: JobCreateRequest;
  readonly startedAt?: string;
  readonly status: JobStatusValue;
  readonly updatedAt: string;
}

/** Persisted metadata describing one generated result file. */
interface JobResult {
  readonly index: number;
  readonly jobId: string;
  readonly mimeType: string;
  readonly path: string;
  readonly sha256: string;
  readonly sizeBytes: number;
}

/** Minimal queue head used by the dispatcher before reserving an engine. */
interface QueuedJobHead {
  readonly id: string;
  readonly model: string;
}

/** Safe caller-facing failure descriptor independent of infrastructure details. */
interface JobResponseError {
  readonly code: string;
  readonly message: string;
}

/** Public job response with internal scheduler and engine metadata removed. */
interface JobResponse {
  readonly cancelRequested: boolean;
  readonly createdAt: string;
  readonly error: JobResponseError | null;
  readonly id: string;
  readonly progress: JobProgress | null;
  readonly request: JobCreateRequest;
  readonly resultUrls: readonly string[];
  readonly startedAt: string | null;
  readonly status: JobStatusValue;
  readonly updatedAt: string;
}

/** Mutable fields accepted by an atomic job transition. */
interface JobTransitionChanges {
  readonly cancelRequested?: boolean;
  readonly engineId?: string | null;
  readonly errorCode?: string | null;
  readonly errorMessage?: string | null;
  readonly leaseUntil?: string | null;
  readonly remoteJobId?: string | null;
}

/** Atomic transition request persisted by the repository. */
interface JobTransition {
  readonly changes: JobTransitionChanges;
  readonly from: JobStatusValue;
  readonly id: string;
  readonly to: JobStatusValue;
}

/**
 * The caller's claim that this submission is one they already made.
 *
 * `scope` is who is claiming it, not what they claimed. The key alone is the
 * caller's to choose, so two callers picking the same string would otherwise
 * share one ledger entry -- and the second would be handed the first's job.
 */
interface IdempotentRequest {
  readonly key: string;
  readonly requestHash: string;
  readonly scope: string;
}

/**
 * What became of one submission.
 *
 * `jobId` is present exactly when there is a job to name: the one just
 * accepted, or the one an identical earlier submission created. A full queue
 * and a conflict name nothing, because nothing was queued.
 */
type Admission =
  | { readonly kind: typeof AdmissionKind.accepted; readonly jobId: string }
  | { readonly kind: typeof AdmissionKind.replayed; readonly jobId: string }
  | { readonly kind: typeof AdmissionKind.full }
  | { readonly kind: typeof AdmissionKind.conflicted };

export type {
  Admission,
  IdempotentRequest,
  ImageToImageRequest,
  InpaintRequest,
  Job,
  JobCommonRequest,
  JobControlNet,
  JobControlNetSelection,
  JobControlNets,
  JobCreateRequest,
  JobGuidance,
  JobHires,
  JobImageReference,
  JobIpAdapter,
  JobLoraSelection,
  JobModeValue,
  JobProgress,
  JobResponse,
  JobResponseError,
  JobResult,
  JobStatusValue,
  JobTransition,
  JobTransitionChanges,
  OutputFormatValue,
  QueuedJobHead,
  TextToImageRequest,
};
