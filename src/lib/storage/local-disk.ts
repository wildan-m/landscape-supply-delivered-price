import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { type ObjectStorage, assertValidKey } from "./types";

/**
 * Stores objects as files under UPLOAD_DIR (default .uploads/, git-ignored)
 * and serves them through the /media route. Meant for development and
 * single-server installs; serverless hosts have no persistent disk.
 */
export class LocalDiskStorage implements ObjectStorage {
  readonly driver = "local" as const;

  constructor(
    private readonly root: string,
    private readonly publicPath = "/media",
  ) {}

  async put(key: string, body: Buffer): Promise<void> {
    const file = this.pathFor(key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, body);
  }

  async delete(key: string): Promise<void> {
    await rm(this.pathFor(key), { force: true });
  }

  url(key: string): string {
    assertValidKey(key);
    return `${this.publicPath}/${key}`;
  }

  /** Used by the /media route; null when the file does not exist. */
  async read(key: string): Promise<Buffer | null> {
    try {
      return await readFile(this.pathFor(key));
    } catch {
      return null;
    }
  }

  private pathFor(key: string): string {
    assertValidKey(key);
    const file = path.resolve(this.root, key);
    // Belt and braces on top of the key pattern: never leave the upload folder.
    if (!file.startsWith(path.resolve(this.root) + path.sep)) throw new Error("Object key escapes the upload folder");
    return file;
  }
}
