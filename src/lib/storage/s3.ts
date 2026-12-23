import "server-only";
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { readCapped, TooLargeError, type ObjectStore, type StoredObject } from "./object-store";

export interface S3StoreConfig {
  /** e.g. a Neon branch storage endpoint, or `https://<account>.r2.cloudflarestorage.com`. */
  endpoint: string;
  /** `eu-central-1` for Neon in Frankfurt; `auto` for R2. */
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
}

const DELETE_BATCH = 1000;

/**
 * S3-compatible object storage (Neon Object Storage, Cloudflare R2). Path-style addressing,
 * which Neon requires and R2 accepts. Server-only: it holds secret credentials.
 */
export function createS3Store(config: S3StoreConfig): ObjectStore {
  const { bucket } = config;
  const client = new S3Client({
    region: config.region,
    endpoint: config.endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  });

  return {
    presignPut: (key, contentType, contentLength, expiresIn, cacheControl) =>
      getSignedUrl(
        client,
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          ContentType: contentType,
          ContentLength: contentLength,
          ...(cacheControl ? { CacheControl: cacheControl } : {}),
        }),
        // Sign the type and length too, so the browser must send exactly what was approved. A signed
        // cache-control must be sent as a header as well, or the signature will not match.
        {
          expiresIn,
          signableHeaders: new Set(["content-type", "content-length", ...(cacheControl ? ["cache-control"] : [])]),
        },
      ),

    presignGet: (key, expiresIn) =>
      getSignedUrl(
        client,
        new GetObjectCommand({
          Bucket: bucket,
          Key: key,
          ResponseContentDisposition: "inline",
          ResponseCacheControl: "private, no-store",
        }),
        { expiresIn },
      ),

    async get(key, maxBytes) {
      let res;
      try {
        res = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      } catch (error) {
        if ((error as { name?: string }).name === "NoSuchKey") return null;
        throw error;
      }
      if ((res.ContentLength ?? 0) > maxBytes) throw new TooLargeError();
      return readCapped(res.Body as AsyncIterable<Uint8Array>, maxBytes);
    },

    async head(key) {
      try {
        const res = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return { size: res.ContentLength ?? 0, contentType: res.ContentType ?? null };
      } catch (error) {
        const name = (error as { name?: string }).name;
        if (name === "NotFound" || name === "NoSuchKey") return null;
        throw error;
      }
    },

    async getRange(key, length) {
      try {
        const res = await client.send(
          new GetObjectCommand({ Bucket: bucket, Key: key, Range: `bytes=0-${Math.max(0, length - 1)}` }),
        );
        return await readCapped(res.Body as AsyncIterable<Uint8Array>, length);
      } catch (error) {
        const name = (error as { name?: string }).name;
        // A store that refuses the range header answers InvalidRange for an object shorter than it.
        if (name === "NoSuchKey" || name === "NotFound" || name === "InvalidRange") return null;
        throw error;
      }
    },

    async put(key, body, contentType, cacheControl) {
      await client.send(
        new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType, CacheControl: cacheControl }),
      );
    },

    async delete(keys) {
      for (let i = 0; i < keys.length; i += DELETE_BATCH) {
        const batch = keys.slice(i, i + DELETE_BATCH);
        await client.send(
          new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true } }),
        );
      }
    },

    async list(prefix) {
      const objects: StoredObject[] = [];
      let token: string | undefined;
      do {
        const res = await client.send(
          new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }),
        );
        for (const item of res.Contents ?? []) {
          if (item.Key) objects.push({ key: item.Key, lastModified: item.LastModified ?? new Date(0) });
        }
        token = res.IsTruncated ? res.NextContinuationToken : undefined;
      } while (token);
      return objects;
    },
  };
}
