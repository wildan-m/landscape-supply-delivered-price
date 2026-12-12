import { DeleteObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { type ObjectStorage, assertValidKey } from "./types";

export interface S3StorageOptions {
  bucket: string;
  region: string;
  /** Custom endpoint for S3-compatible services (R2, B2, MinIO); omit for AWS S3. */
  endpoint?: string;
  /** Path-style URLs, needed by MinIO and some other S3-compatible services. */
  forcePathStyle?: boolean;
  /** Public base URL for the bucket or its CDN, e.g. https://media.groundload.test */
  publicBaseUrl: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  client?: Pick<S3Client, "send">;
}

/** Listing photos in an S3-compatible bucket, served from its public URL or CDN. */
export class S3Storage implements ObjectStorage {
  readonly driver = "s3" as const;
  private readonly client: Pick<S3Client, "send">;

  constructor(private readonly options: S3StorageOptions) {
    this.client =
      options.client ??
      new S3Client({
        region: options.region,
        endpoint: options.endpoint,
        forcePathStyle: options.forcePathStyle,
        // Without explicit keys the SDK uses its default chain (environment, instance role).
        credentials:
          options.accessKeyId && options.secretAccessKey
            ? { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey }
            : undefined,
      });
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    assertValidKey(key);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.options.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        // Keys are unique per upload and never rewritten, so browsers and CDNs may cache them forever.
        CacheControl: "public, max-age=31536000, immutable",
      }),
    );
  }

  async delete(key: string): Promise<void> {
    assertValidKey(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.options.bucket, Key: key }));
  }

  url(key: string): string {
    assertValidKey(key);
    return `${this.options.publicBaseUrl.replace(/\/+$/, "")}/${key}`;
  }
}
