import { decodeUtf8, encodeUtf8, type Utf8DecodeOptions } from "@opencraft/appserver-protocol/portable-runtime";

export { decodeUtf8, encodeUtf8, type Utf8DecodeOptions };

function sequenceLength(first: number): number {
  if (first <= 0x7f) return 1;
  if (first >= 0xc2 && first <= 0xdf) return 2;
  if (first >= 0xe0 && first <= 0xef) return 3;
  if (first >= 0xf0 && first <= 0xf4) return 4;
  return 1;
}

/** Stateful decoder for PTY/SSE chunks which may split a UTF-8 scalar. */
export class Utf8StreamDecoder {
  private pending: Uint8Array = new Uint8Array();

  decode(input: Uint8Array = new Uint8Array(), options: { readonly stream?: boolean } = {}): string {
    const bytes = new Uint8Array(this.pending.byteLength + input.byteLength);
    bytes.set(this.pending);
    bytes.set(input, this.pending.byteLength);
    this.pending = new Uint8Array();

    let completeLength = bytes.byteLength;
    if (options.stream === true && bytes.byteLength > 0) {
      let start = bytes.byteLength - 1;
      while (start > 0 && bytes.byteLength - start < 4 && (bytes[start]! & 0xc0) === 0x80) start -= 1;
      const expected = sequenceLength(bytes[start]!);
      if (expected > bytes.byteLength - start) completeLength = start;
      if (completeLength < bytes.byteLength) this.pending = bytes.slice(completeLength);
    }
    return decodeUtf8(bytes.subarray(0, completeLength));
  }
}
