import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { dirname, join, normalize, sep } from "node:path";

/**
 * Where sealed backups go. Local directory now; an S3-compatible implementation only has to
 * provide these three methods (put must be atomic: readers never see partial objects).
 */
export interface BackupStore {
  readonly kind: string;
  put(key: string, data: Uint8Array): Promise<{ location: string }>;
  get(key: string): Promise<Uint8Array | undefined>;
  list(prefix: string): Promise<string[]>;
}

function safeKey(key: string): string {
  const n = normalize(key);
  if (n.startsWith("..") || n.startsWith(sep) || n.includes(`..${sep}`)) throw new Error(`invalid backup key ${key}`);
  return n;
}

export class LocalDirBackupStore implements BackupStore {
  readonly kind = "local";
  constructor(private readonly dir: string) {}

  async put(key: string, data: Uint8Array): Promise<{ location: string }> {
    const path = join(this.dir, safeKey(key));
    await mkdir(dirname(path), { recursive: true });
    const tmp = `${path}.tmp-${process.pid}`;
    await writeFile(tmp, data, { flag: "w", mode: 0o600 });
    await rename(tmp, path);
    return { location: `file://${path}` };
  }

  async get(key: string): Promise<Uint8Array | undefined> {
    try {
      return await readFile(join(this.dir, safeKey(key)));
    } catch {
      return undefined;
    }
  }

  async list(prefix: string): Promise<string[]> {
    const base = join(this.dir, safeKey(prefix));
    try {
      return (await readdir(base)).map((f) => join(prefix, f));
    } catch {
      return [];
    }
  }
}

/** In-memory store for tests. */
export class MemoryBackupStore implements BackupStore {
  readonly kind = "memory";
  readonly objects = new Map<string, Uint8Array>();
  async put(key: string, data: Uint8Array) {
    this.objects.set(key, Buffer.from(data));
    return { location: `memory://${key}` };
  }
  async get(key: string) {
    return this.objects.get(key);
  }
  async list(prefix: string) {
    return [...this.objects.keys()].filter((k) => k.startsWith(prefix));
  }
}

