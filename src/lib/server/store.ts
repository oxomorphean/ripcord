import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { PlanRecord } from "../record";

/**
 * One SQLite file. A plan is sealed with AES-256-GCM before it is written, so a copied file shows
 * how many plans there are and when they changed, and no price, size, address or grant.
 */

function loadKey(directory: string): Buffer {
  const given = process.env.RIPCORD_SECRET;
  if (given) {
    if (given.length < 32) throw new Error("RIPCORD_SECRET must be at least 32 characters");
    return createHash("sha256").update(given, "utf8").digest();
  }
  const file = join(directory, "secret.key");
  if (!existsSync(file))
    writeFileSync(file, randomBytes(32).toString("hex"), { mode: 0o600, flag: "wx" });
  const key = Buffer.from(readFileSync(file, "utf8").trim(), "hex");
  if (key.length !== 32) throw new Error("data/secret.key is damaged");
  return key;
}

const hash = (token: string) => createHash("sha256").update(token, "utf8").digest();

export class Store {
  private readonly db: DatabaseSync;
  private readonly key: Buffer;

  constructor(directory: string) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.key = loadKey(directory);
    const file = join(directory, "ripcord.db");
    this.db = new DatabaseSync(file);
    if (file !== ":memory:") chmodSync(file, 0o600);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS plans (
        id TEXT PRIMARY KEY,
        access BLOB NOT NULL,
        open INTEGER NOT NULL,
        sealed BLOB NOT NULL,
        version INTEGER NOT NULL,
        updated INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS plans_open ON plans (open);
      CREATE TABLE IF NOT EXISTS lease (
        name TEXT PRIMARY KEY,
        owner TEXT NOT NULL,
        until INTEGER NOT NULL
      ) STRICT;
    `);
  }

  close() {
    this.db.close();
  }

  private seal(id: string, record: PlanRecord): Buffer {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    // Binding the id stops one row's contents from being swapped for another's.
    cipher.setAAD(Buffer.from(id));
    const body = Buffer.concat([cipher.update(JSON.stringify(record), "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]);
  }

  private open(id: string, sealed: Uint8Array): PlanRecord {
    const bytes = Buffer.from(sealed);
    const decipher = createDecipheriv("aes-256-gcm", this.key, bytes.subarray(0, 12));
    decipher.setAAD(Buffer.from(id));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return JSON.parse(
      Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8"),
    ) as PlanRecord;
  }

  /** Returns the access token. Only its hash is kept, so it cannot be read back. */
  create(record: PlanRecord): string {
    const token = randomBytes(32).toString("base64url");
    this.db
      .prepare(
        "INSERT INTO plans (id, access, open, sealed, version, updated) VALUES (?, ?, ?, ?, 1, ?)",
      )
      .run(
        record.id,
        hash(token),
        isOpen(record) ? 1 : 0,
        this.seal(record.id, record),
        Date.now(),
      );
    return token;
  }

  read(id: string): { record: PlanRecord; version: number } | null {
    const row = this.db.prepare("SELECT sealed, version FROM plans WHERE id = ?").get(id) as
      { sealed: Uint8Array; version: number } | undefined;
    return row ? { record: this.open(id, row.sealed), version: row.version } : null;
  }

  allowed(id: string, token: string): boolean {
    const row = this.db.prepare("SELECT access FROM plans WHERE id = ?").get(id) as
      { access: Uint8Array } | undefined;
    // The comparison runs either way, so timing does not tell a wrong id from a wrong token.
    const known = row ? Buffer.from(row.access) : randomBytes(32);
    return timingSafeEqual(known, hash(token)) && Boolean(row);
  }

  /** Writes only over the version that was read. A lost race throws instead of losing a step. */
  write(record: PlanRecord, version: number): number {
    const done = this.db
      .prepare(
        "UPDATE plans SET sealed = ?, open = ?, version = version + 1, updated = ? WHERE id = ? AND version = ?",
      )
      .run(this.seal(record.id, record), isOpen(record) ? 1 : 0, Date.now(), record.id, version);
    if (Number(done.changes) !== 1) throw new Error("plan_changed");
    return version + 1;
  }

  openIds(): string[] {
    return (this.db.prepare("SELECT id FROM plans WHERE open = 1").all() as { id: string }[]).map(
      (row) => row.id,
    );
  }

  count(): number {
    return (
      this.db.prepare("SELECT COUNT(*) AS n FROM plans WHERE open = 1").get() as { n: number }
    ).n;
  }

  /** Two watchers on one file would sell twice, so only the holder of the lease may act. */
  hold(owner: string, forMs: number, now = Date.now()): boolean {
    const done = this.db
      .prepare(
        `INSERT INTO lease (name, owner, until) VALUES ('watcher', ?, ?)
         ON CONFLICT (name) DO UPDATE SET owner = excluded.owner, until = excluded.until
         WHERE lease.owner = excluded.owner OR lease.until < ?`,
      )
      .run(owner, now + forMs, now);
    return Number(done.changes) === 1;
  }
}

export function isOpen(record: PlanRecord): boolean {
  if (record.life === "done") return false;
  return true;
}
