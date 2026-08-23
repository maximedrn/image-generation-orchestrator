/** Durable metadata of one image uploaded as generation input. */
interface InputImage {
  readonly createdAt: string;
  readonly height: number;
  readonly id: string;
  readonly mimeType: string;
  readonly path: string;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly width: number;
}

/** Public view of one uploaded image, with its on-disk location removed. */
interface InputImageResponse {
  readonly createdAt: string;
  readonly height: number;
  readonly id: string;
  readonly mimeType: string;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly width: number;
}

/** File the storage published, before the registry gives it an identity. */
interface StoredInputFile {
  readonly mimeType: string;
  readonly path: string;
  readonly sha256: string;
  readonly sizeBytes: number;
}

export type { InputImage, InputImageResponse, StoredInputFile };
