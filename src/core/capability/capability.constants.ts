/**
 * Single source for the capability words several vocabularies happen to share.
 *
 * `ModelFeature`, `JobMode` and `EngineFeature` stay separate objects on
 * purpose: what an operator declares, what a caller asks for and what an engine
 * reports must be free to diverge. Only the spelling of the words is shared, so
 * renaming one capability cannot silently reinterpret another layer.
 */
const CapabilityWord = {
  controlNet: "control-net",
  hires: "hires",
  imageToImage: "image-to-image",
  inpaint: "inpaint",
  ipAdapter: "ip-adapter",
  lora: "lora",
  multiControlNet: "multi-control-net",
  referenceImages: "reference-images",
  textToImage: "text-to-image",
} as const;

export { CapabilityWord };
