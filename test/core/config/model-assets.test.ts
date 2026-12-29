import { expect, test } from "bun:test";
import {
  type ModelAssets,
  ModelAssetsSchema,
} from "@app/core/config/schema/model-assets.schema";
import { MixedAssets, NativeModel } from "@test/fixtures/control-net.fixture";
import { Schema } from "effect";

/**
 * Decodes the public catalog with the same path rules as the YAML loader.
 * @param {unknown} input - Untrusted asset catalog.
 * @return {ModelAssets} Validated inventory.
 */
const decodeAssets: (input: unknown) => ModelAssets =
  Schema.decodeUnknownSync(ModelAssetsSchema);

test("accepts staged GGUF weights only at the declared model paths", (): void => {
  expect(decodeAssets(MixedAssets)).toEqual(MixedAssets);
  expect(
    (): ModelAssets =>
      decodeAssets({
        ...MixedAssets,
        checkpoints: { other: MixedAssets.checkpoints.default },
      }),
  ).toThrow();
  expect(
    (): ModelAssets =>
      decodeAssets({
        ...MixedAssets,
        guides: {
          pose: {
            ...MixedAssets.checkpoints.default,
            file: NativeModel.invalidGuide,
          },
        },
      }),
  ).toThrow();
});
