// Frame = 4-byte unsigned big-endian length N, then N bytes of UTF-8 JSON.
// Same framing on every leg: app/CLI/MCP <-> host socket <-> vsock <-> minid.

export const MAX_FRAME = 16 * 1024 * 1024;

export function encodeFrame(msg: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(msg), "utf8");
  if (body.length > MAX_FRAME) throw new Error(`frame too large: ${body.length}`);
  const head = Buffer.alloc(4);
  head.writeUInt32BE(body.length, 0);
  return Buffer.concat([head, body]);
}

export class FrameDecoder {
  private buf: Buffer = Buffer.alloc(0);
  constructor(private onMessage: (msg: any) => void, private onError: (e: Error) => void = () => {}) {}

  push(chunk: Buffer) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    while (this.buf.length >= 4) {
      const n = this.buf.readUInt32BE(0);
      if (n > MAX_FRAME) {
        this.onError(new Error(`frame too large: ${n}`));
        this.buf = Buffer.alloc(0);
        return;
      }
      if (this.buf.length < 4 + n) return;
      const body = this.buf.subarray(4, 4 + n);
      this.buf = this.buf.subarray(4 + n);
      try {
        this.onMessage(JSON.parse(body.toString("utf8")));
      } catch (e) {
        this.onError(e as Error);
      }
    }
  }
}
