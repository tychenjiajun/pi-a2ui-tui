import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_IMAGE_BYTES, imageSource } from "../src/renderer.js";

test("image sources are bounded and must be regular image files", () => {
  const directory = mkdtempSync(join(tmpdir(), "a2ui-image-"));
  try {
    const small = join(directory, "small.png");
    writeFileSync(small, Buffer.alloc(64, 1));
    assert.equal(imageSource(small)?.mime, "image/png");
    assert.ok(imageSource(small)!.base64.length > 0);

    const large = join(directory, "large.png");
    writeFileSync(large, Buffer.alloc(MAX_IMAGE_BYTES + 1, 1));
    assert.equal(imageSource(large), undefined, "oversized local files are ignored");

    const text = join(directory, "notes.txt");
    writeFileSync(text, "not an image");
    assert.equal(imageSource(text), undefined, "non-image files are ignored");

    mkdirSync(join(directory, "folder.png"));
    assert.equal(imageSource(join(directory, "folder.png")), undefined, "directories are ignored");

    assert.equal(imageSource("relative.png"), undefined, "only absolute paths are read");

    const uri = `data:image/png;base64,${Buffer.alloc(8, 1).toString("base64")}`;
    assert.equal(imageSource(uri)?.mime, "image/png");
    const oversized = Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 4;
    assert.equal(
      imageSource(`data:image/png;base64,${"A".repeat(oversized)}`),
      undefined,
      "oversized URIs are ignored",
    );
    assert.equal(imageSource("data:text/plain;base64,aGk="), undefined);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("unreadable image paths fail closed instead of throwing", () => {
  const directory = mkdtempSync(join(tmpdir(), "a2ui-image-"));
  try {
    assert.equal(imageSource(join(directory, "missing", "photo.png")), undefined, "missing files are ignored");

    const dangling = join(directory, "dangling.png");
    symlinkSync(join(directory, "absent.png"), dangling);
    assert.equal(imageSource(dangling), undefined, "dangling symlinks are ignored");

    const loop = join(directory, "loop.png");
    symlinkSync(loop, loop);
    assert.equal(imageSource(loop), undefined, "symlink loops are ignored");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
