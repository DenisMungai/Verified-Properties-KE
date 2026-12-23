import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDevDiskStore, createUploadToken, devObjectPath, isSafeDevKey, verifyUploadToken } from "./dev-disk";
import { TooLargeError } from "./object-store";

const secret = "a".repeat(40);
const grant = {
  bucket: "private" as const,
  key: "uploads/u_owner/abc",
  contentType: "image/jpeg",
  contentLength: 1234,
  expiresAt: 2_000,
};

describe("dev upload tokens", () => {
  it("round-trip before expiry", () => {
    expect(verifyUploadToken(createUploadToken(grant, secret), secret, 1_000)).toEqual(grant);
  });

  it("are refused when expired, tampered with or signed with another secret", () => {
    const token = createUploadToken(grant, secret);
    expect(verifyUploadToken(token, secret, 2_001)).toBeNull();
    expect(verifyUploadToken(token, "b".repeat(40), 1_000)).toBeNull();

    const forged = Buffer.from(JSON.stringify({ ...grant, contentLength: 9_999_999 })).toString("base64url");
    expect(verifyUploadToken(`${forged}.${token.split(".")[1]}`, secret, 1_000)).toBeNull();
    expect(verifyUploadToken("garbage", secret, 1_000)).toBeNull();
    expect(verifyUploadToken(`${token}.extra`, secret, 1_000)).toBeNull();
  });

  it("are refused for unsafe keys even when correctly signed", () => {
    const token = createUploadToken({ ...grant, key: "uploads/../../etc/passwd" }, secret);
    expect(verifyUploadToken(token, secret, 1_000)).toBeNull();
  });
});

describe("dev disk keys", () => {
  it("reject traversal and odd characters", () => {
    for (const key of ["../x", "uploads/../x", "/abs", "a//b", "a/b.png", "a\\b", "a/./b", ""]) {
      expect(isSafeDevKey(key), key).toBe(false);
    }
    expect(isSafeDevKey("listings/abc/def-480.webp")).toBe(true);
    expect(() => devObjectPath("/root", "public", "../private/x")).toThrow();
  });
});

describe("dev disk store", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "vpk-dev-store-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("stores, lists, caps and deletes objects inside its bucket folder", async () => {
    const store = createDevDiskStore("public", secret, root);
    await store.put("listings/a/b-480.webp", Buffer.from("hello"), "image/webp");
    expect((await store.get("listings/a/b-480.webp", 100))?.toString()).toBe("hello");
    await expect(store.get("listings/a/b-480.webp", 2)).rejects.toBeInstanceOf(TooLargeError);
    expect((await store.list("listings/")).map((o) => o.key)).toEqual(["listings/a/b-480.webp"]);
    expect(await createDevDiskStore("private", secret, root).list("")).toEqual([]);

    await store.delete(["listings/a/b-480.webp"]);
    expect(await store.get("listings/a/b-480.webp", 100)).toBeNull();
  });

  it("signs uploads for the bucket that issued them", async () => {
    const url = await createDevDiskStore("private", secret, root).presignPut("uploads/u/x", "image/png", 10, 300);
    const token = decodeURIComponent(new URL(url, "http://localhost").searchParams.get("t") ?? "");
    expect(verifyUploadToken(token, secret)).toMatchObject({
      bucket: "private",
      key: "uploads/u/x",
      contentType: "image/png",
      contentLength: 10,
    });

    // Photo and avatar variants are PUT straight to their final public keys (prompt
    // `free-tier-hosting` decision 2), so the public bucket signs uploads too.
    const publicUrl = await createDevDiskStore("public", secret, root).presignPut(
      "listings/a/b-480.webp",
      "image/webp",
      10,
      300,
    );
    const publicToken = decodeURIComponent(new URL(publicUrl, "http://localhost").searchParams.get("t") ?? "");
    expect(verifyUploadToken(publicToken, secret)).toMatchObject({ bucket: "public", key: "listings/a/b-480.webp" });
  });

  it("reports size and the webp content type without reading the body, and ranges the first bytes", async () => {
    const store = createDevDiskStore("public", secret, root);
    await store.put("listings/a/b-480.webp", Buffer.from("RIFF....WEBP"), "image/webp");
    expect(await store.head("listings/a/b-480.webp")).toEqual({ size: 12, contentType: "image/webp" });
    expect(await store.head("listings/a/missing-480.webp")).toBeNull();
    expect((await store.getRange("listings/a/b-480.webp", 4))?.toString()).toBe("RIFF");
    expect((await store.getRange("listings/a/b-480.webp", 100))?.length).toBe(12);
    expect(await store.getRange("listings/a/missing-480.webp", 4)).toBeNull();
  });
});
