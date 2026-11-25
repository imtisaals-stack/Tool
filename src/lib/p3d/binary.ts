const latin1 = new TextDecoder("latin1");

export class BinReader {
  view: DataView;
  off = 0;

  constructor(buffer: ArrayBuffer | Uint8Array) {
    if (buffer instanceof Uint8Array) {
      this.view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    } else {
      this.view = new DataView(buffer);
    }
  }

  get length() {
    return this.view.byteLength;
  }

  remaining() {
    return this.view.byteLength - this.off;
  }

  u8() {
    const v = this.view.getUint8(this.off);
    this.off += 1;
    return v;
  }

  u32() {
    const v = this.view.getUint32(this.off, true);
    this.off += 4;
    return v;
  }

  f32() {
    const v = this.view.getFloat32(this.off, true);
    this.off += 4;
    return v;
  }

  bytes(n: number) {
    const start = this.view.byteOffset + this.off;
    const a = new Uint8Array(this.view.buffer, start, n);
    this.off += n;
    return a.slice();
  }

  fourcc() {
    const a = this.u8();
    const b = this.u8();
    const c = this.u8();
    const d = this.u8();
    return String.fromCharCode(a, b, c, d);
  }

  cstr(max = 4096) {
    const startOff = this.off;
    const limit = Math.min(this.view.byteLength, this.off + max);
    while (this.off < limit && this.view.getUint8(this.off) !== 0) this.off += 1;
    const start = this.view.byteOffset + startOff;
    const s = latin1.decode(new Uint8Array(this.view.buffer, start, this.off - startOff));
    if (this.off < this.view.byteLength) this.off += 1;
    return s;
  }
}

export class BinWriter {
  buf: Uint8Array;
  view: DataView;
  off = 0;

  constructor(cap = 1024 * 256) {
    this.buf = new Uint8Array(cap);
    this.view = new DataView(this.buf.buffer);
  }

  ensure(n: number) {
    if (this.off + n <= this.buf.length) return;
    let size = this.buf.length;
    while (size < this.off + n) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.off));
    this.buf = next;
    this.view = new DataView(this.buf.buffer);
  }

  u8(v: number) {
    this.ensure(1);
    this.buf[this.off++] = v & 0xff;
  }

  u32(v: number) {
    this.ensure(4);
    this.view.setUint32(this.off, v >>> 0, true);
    this.off += 4;
  }

  f32(v: number) {
    this.ensure(4);
    this.view.setFloat32(this.off, v, true);
    this.off += 4;
  }

  bytes(a: Uint8Array) {
    this.ensure(a.length);
    this.buf.set(a, this.off);
    this.off += a.length;
  }

  fourcc(s: string) {
    this.ensure(4);
    this.buf[this.off++] = s.charCodeAt(0) & 0xff;
    this.buf[this.off++] = s.charCodeAt(1) & 0xff;
    this.buf[this.off++] = s.charCodeAt(2) & 0xff;
    this.buf[this.off++] = s.charCodeAt(3) & 0xff;
  }

  cstr(s: string) {
    this.ensure(s.length + 1);
    for (let i = 0; i < s.length; i++) this.buf[this.off++] = s.charCodeAt(i) & 0xff;
    this.buf[this.off++] = 0;
  }

  fixedCstr(s: string, size: number) {
    this.ensure(size);
    const n = Math.min(s.length, size - 1);
    for (let i = 0; i < n; i++) this.buf[this.off++] = s.charCodeAt(i) & 0xff;
    for (let i = n; i < size; i++) this.buf[this.off++] = 0;
  }

  toUint8Array() {
    return this.buf.slice(0, this.off);
  }
}
