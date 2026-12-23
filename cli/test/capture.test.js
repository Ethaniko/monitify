import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { OutputBuffer } from "../src/capture.js";

describe("OutputBuffer", () => {
  it("keeps full output when under maxBytes", () => {
    const buf = new OutputBuffer(100);
    buf.push("hello ");
    buf.push("world");
    const res = buf.toResult();
    assert.equal(res.text, "hello world");
    assert.equal(res.truncated, false);
    assert.equal(res.droppedBytes, 0);
    assert.equal(res.totalBytes, 11);
  });

  it("preserves head (25%) and tail (75%) when exceeding maxBytes", () => {
    const buf = new OutputBuffer(100);
    const head = "A".repeat(40);
    const middle = "M".repeat(200);
    const tail = "END: No space left on device";
    buf.push(head + middle + tail);

    const res = buf.toResult();
    assert.equal(res.truncated, true);
    assert.ok(res.droppedBytes > 0);
    assert.ok(res.text.startsWith("A".repeat(25)));
    assert.ok(res.text.includes("monitify truncated"));
    assert.ok(res.text.endsWith(tail));
  });

  it("handles multiple streamed chunks across the truncation boundary", () => {
    const buf = new OutputBuffer(40);
    for (let i = 0; i < 20; i += 1) {
      buf.push(`line-${String(i).padStart(2, "0")}\n`);
    }
    const res = buf.toResult();
    assert.equal(res.truncated, true);
    assert.ok(res.text.startsWith("line-00\n"));
    assert.ok(res.text.endsWith("line-19\n"));
  });
});
