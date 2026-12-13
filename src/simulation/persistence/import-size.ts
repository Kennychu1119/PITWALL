export function assertImportSize(input: string | Blob, maxBytes: number, message: string) {
  const exceedsLimit = typeof input === "string"
    ? input.length > maxBytes || new TextEncoder().encode(input).byteLength > maxBytes
    : input.size > maxBytes;
  if (exceedsLimit) throw new Error(message);
}
