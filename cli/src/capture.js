export class OutputBuffer {
  constructor(maxBytes = 64 * 1024) {
    this.maxBytes = Math.max(0, maxBytes);
    this.headLimit = Math.floor(this.maxBytes * 0.25);
    this.tailLimit = this.maxBytes - this.headLimit;

    this.headChunks = [];
    this.headBytes = 0;

    this.tailChunks = [];
    this.tailBytes = 0;

    this.totalBytes = 0;
    this.truncated = false;
  }

  push(chunk) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (buf.length === 0) return;

    this.totalBytes += buf.length;
    if (this.maxBytes === 0) {
      this.truncated = true;
      return;
    }

    if (!this.truncated && this.headBytes + buf.length <= this.maxBytes) {
      this.headChunks.push(buf);
      this.headBytes += buf.length;
      return;
    }

    if (!this.truncated) {
      // Transition into head+tail mode preserving exact byte split
      const combined = Buffer.concat([...this.headChunks, buf]);
      this.truncated = true;

      if (this.headLimit > 0) {
        this.headChunks = [combined.subarray(0, this.headLimit)];
        this.headBytes = this.headLimit;
      } else {
        this.headChunks = [];
        this.headBytes = 0;
      }

      const tailSource = combined.subarray(this.headLimit);
      this.tailChunks = [];
      this.tailBytes = 0;
      this.#appendTail(tailSource);
      return;
    }

    this.#appendTail(buf);
  }

  #appendTail(buf) {
    if (this.tailLimit <= 0 || buf.length === 0) return;

    if (buf.length >= this.tailLimit) {
      this.tailChunks = [buf.subarray(buf.length - this.tailLimit)];
      this.tailBytes = this.tailLimit;
      return;
    }

    this.tailChunks.push(buf);
    this.tailBytes += buf.length;

    while (this.tailBytes > this.tailLimit && this.tailChunks.length > 0) {
      const overflow = this.tailBytes - this.tailLimit;
      const first = this.tailChunks[0];
      if (first.length <= overflow) {
        this.tailChunks.shift();
        this.tailBytes -= first.length;
      } else {
        this.tailChunks[0] = first.subarray(overflow);
        this.tailBytes -= overflow;
      }
    }
  }

  get droppedBytes() {
    if (!this.truncated) return 0;
    return Math.max(0, this.totalBytes - this.headBytes - this.tailBytes);
  }

  toResult() {
    if (!this.truncated) {
      return {
        text: Buffer.concat(this.headChunks).toString("utf8"),
        truncated: false,
        droppedBytes: 0,
        totalBytes: this.totalBytes,
      };
    }

    const headText = this.headChunks.length > 0
      ? Buffer.concat(this.headChunks).toString("utf8")
      : "";
    const tailText = this.tailChunks.length > 0
      ? Buffer.concat(this.tailChunks).toString("utf8")
      : "";
    const dropped = this.droppedBytes;
    const marker = `\n... [monitify truncated ${dropped} bytes] ...\n`;

    return {
      text: `${headText}${marker}${tailText}`,
      truncated: true,
      droppedBytes: dropped,
      totalBytes: this.totalBytes,
    };
  }
}
