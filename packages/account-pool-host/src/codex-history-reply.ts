import { setImmediate as yieldToIo } from "node:timers/promises";

type Span = readonly [start: number, end: number];
type Field = readonly [key: string | undefined, value: Span];
const whitespace = (byte: number | undefined) => byte === 32 || byte === 9 || byte === 10 || byte === 13;
const invalid = () => new SyntaxError("Invalid native history envelope");

/** Walk the trusted native JSON's structural spans without materializing its
 * transcript. Only envelope fields and direct publication references are decoded. */
class JsonSpans {
  private nextYield = 256 * 1024;

  constructor(
    private readonly bytes: Buffer,
    private readonly signal: AbortSignal,
  ) {}

  private checkpoint(offset: number) {
    if (offset < this.nextYield) return false;
    this.nextYield = offset + 256 * 1024;
    return true;
  }

  private *nonspace(offset: number): Generator<null, number> {
    while (whitespace(this.bytes[offset])) {
      if (this.checkpoint(offset++)) yield null;
    }
    return offset;
  }

  private *valueEnd(start: number): Generator<null, number> {
    const first = this.bytes[start];
    if (first === undefined) throw invalid();
    if (first !== 34 && first !== 123 && first !== 91) {
      let end = start;
      while (
        end < this.bytes.length &&
        !whitespace(this.bytes[end]) &&
        this.bytes[end] !== 44 &&
        this.bytes[end] !== 93 &&
        this.bytes[end] !== 125
      ) {
        if (this.checkpoint(end++)) yield null;
      }
      if (end === start) throw invalid();
      return end;
    }
    // Track bracket types and escapes while skipping opaque nested content.
    const stack: number[] = [];
    let quoted = false;
    for (let offset = start; offset < this.bytes.length; offset++) {
      if (this.checkpoint(offset)) yield null;
      const byte = this.bytes[offset];
      if (quoted) {
        if (byte === 92) offset++;
        else if (byte === 34) {
          quoted = false;
          if (!stack.length) return offset + 1;
        }
      } else if (byte === 34) quoted = true;
      else if (byte === 123 || byte === 91) {
        if (stack.length >= 256) throw invalid();
        stack.push(byte === 123 ? 125 : 93);
      } else if (byte === 125 || byte === 93) {
        if (byte !== stack.pop()) throw invalid();
        if (!stack.length) return offset + 1;
      }
    }
    throw invalid();
  }

  private *fields(start: number, array = false): Generator<Field | null, number> {
    const close = array ? 93 : 125;
    if (this.bytes[start] !== (array ? 91 : 123)) throw invalid();
    let offset = start + 1;
    offset = yield* this.nonspace(offset);
    if (this.bytes[offset] === close) return offset + 1;
    for (;;) {
      let key: string | undefined;
      if (!array) {
        if (this.bytes[offset] !== 34) throw invalid();
        const end = yield* this.valueEnd(offset);
        key = this.string([offset, end]);
        offset = yield* this.nonspace(end);
        if (this.bytes[offset++] !== 58) throw invalid();
      }
      offset = yield* this.nonspace(offset);
      const end = yield* this.valueEnd(offset);
      yield [key, [offset, end]];
      offset = yield* this.nonspace(end);
      if (this.bytes[offset] === close) return offset + 1;
      if (this.bytes[offset++] !== 44) throw invalid();
      offset = yield* this.nonspace(offset);
    }
  }

  private string(span: Span): string | undefined {
    const [start, end] = span;
    if (this.bytes[start] !== 34) return;
    if (end - start > 4096) throw invalid();
    return JSON.parse(this.bytes.toString("utf8", start, end)) as string;
  }

  private async walk(start: number, visit: (field: Field) => void, array = false): Promise<number> {
    const iterator = this.fields(start, array);
    for (;;) {
      const step = iterator.next();
      if (step.done) return step.value;
      if (step.value) visit(step.value);
      else await yieldToIo(undefined, { signal: this.signal });
    }
  }

  async envelope(): Promise<{ id?: string; idSpan?: Span; result?: Span; error?: Span; notification: boolean }> {
    this.signal.throwIfAborted();
    let start = 0;
    while (whitespace(this.bytes[start])) {
      if (this.checkpoint(start++)) await yieldToIo(undefined, { signal: this.signal });
    }
    let idSpan: Span | undefined,
      result: Span | undefined,
      error: Span | undefined,
      notification = false;
    let end = await this.walk(start, ([key, span]) => {
      // Duplicate routing keys would make routing differ from JSON.parse.
      if (key === "id") {
        if (idSpan) throw invalid();
        idSpan = span;
      }
      if (key === "result") {
        if (result) throw invalid();
        result = span;
      }
      if (key === "error") {
        if (error) throw invalid();
        error = span;
      }
      if (key === "method" && this.bytes[span[0]] === 34) notification = true;
    });
    while (whitespace(this.bytes[end])) {
      if (this.checkpoint(end++)) await yieldToIo(undefined, { signal: this.signal });
    }
    if (end !== this.bytes.length) throw invalid();
    return { id: idSpan && this.string(idSpan), idSpan, result, error, notification };
  }

  async references(result: Span | undefined): Promise<string[]> {
    if (!result || this.bytes[result[0]] !== 123) return [];
    // Reset the checkpoint for each traversal over an already scanned span.
    this.nextYield = result[0] + 256 * 1024;
    const fields = new Map<string, Span>();
    await this.walk(result[0], ([key, span]) => {
      if (key === "threadId" || key === "thread_id" || key === "thread" || key === "threadIds") fields.set(key, span);
    });
    const ids = new Set<string>();
    const add = (span?: Span) => {
      const id = span && this.string(span);
      if (id === undefined) return;
      ids.add(id);
      if (ids.size > 64) throw invalid();
    };
    add(fields.get("threadId"));
    add(fields.get("thread_id"));
    const thread = fields.get("thread");
    if (thread && this.bytes[thread[0]] === 123) {
      this.nextYield = thread[0] + 256 * 1024;
      let id: Span | undefined;
      await this.walk(thread[0], ([key, span]) => {
        if (key === "id") id = span;
      });
      add(id);
    }
    const list = fields.get("threadIds");
    if (list && this.bytes[list[0]] === 91) {
      this.nextYield = list[0] + 256 * 1024;
      await this.walk(list[0], ([, span]) => add(span), true);
    }
    return [...ids];
  }
}

export async function inspectNativeHistoryReply(bytes: Buffer, wireId: string, signal: AbortSignal) {
  const scanner = new JsonSpans(bytes, signal);
  const { id, idSpan, result, error, notification } = await scanner.envelope();
  if (notification || id !== wireId || !idSpan) return;
  if (Boolean(result) === Boolean(error)) throw invalid();
  return { bytes, idSpan, error, references: await scanner.references(result) };
}

export type NativeHistoryReply = NonNullable<Awaited<ReturnType<typeof inspectNativeHistoryReply>>>;
