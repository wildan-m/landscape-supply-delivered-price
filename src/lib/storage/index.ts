import path from "node:path";
import { LocalDiskStorage } from "./local-disk";
import { S3Storage } from "./s3";
import type { ObjectStorage } from "./types";

export type { ObjectStorage } from "./types";
export { LocalDiskStorage } from "./local-disk";

type Env = Record<string, string | undefined>;

/**
 * STORAGE_DRIVER=s3 uses the S3-compatible bucket described by the S3_* variables;
 * anything else stores files on local disk under UPLOAD_DIR.
 */
export function selectStorage(env: Env = process.env): ObjectStorage {
  if (env.STORAGE_DRIVER === "s3") {
    const required = ["S3_BUCKET", "S3_REGION", "S3_PUBLIC_BASE_URL"] as const;
    const missing = required.filter((name) => !env[name]);
    if (missing.length) throw new Error(`STORAGE_DRIVER=s3 needs ${missing.join(", ")}`);
    return new S3Storage({
      bucket: env.S3_BUCKET as string,
      region: env.S3_REGION as string,
      endpoint: env.S3_ENDPOINT || undefined,
      forcePathStyle: env.S3_FORCE_PATH_STYLE === "true",
      publicBaseUrl: env.S3_PUBLIC_BASE_URL as string,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    });
  }
  return new LocalDiskStorage(localUploadDir(env));
}

export function localUploadDir(env: Env = process.env): string {
  // A runtime folder, not part of the build: the comment stops Turbopack from tracing the whole project for it.
  return path.resolve(/* turbopackIgnore: true */ env.UPLOAD_DIR || ".uploads");
}

let cached: ObjectStorage | undefined;

export function getStorage(): ObjectStorage {
  cached ??= selectStorage();
  return cached;
}
