/**
 * Copies every file on Cloudinary to the server's disk, so all images also live in the uploads folder.
 * Safe to run again and again: files already copied (same size) are skipped. Runs daily from cron.
 *
 *   node dist/scripts/mirrorCloudinaryToUploads.js            (on the server, after a build)
 *   npx tsx src/scripts/mirrorCloudinaryToUploads.ts          (from source)
 *
 * Public files  -> <UPLOAD_STORAGE_ROOT>/cloudinary/<image|video|raw>/<public_id>.<format>
 *                  served at /uploads/cloudinary/<image|video|raw>/<public_id>.<format>
 *                  (the Cloudinary address  .../<type>/upload/v123/<public_id>.<format>  maps straight to it)
 * Private files (scanned bills, backups: they hold GSTINs, phone numbers, customer data) are NOT put
 * in the public folder: they go to CLOUDINARY_PRIVATE_BACKUP_DIR (default /var/backups/cloudinary-private).
 * Files the app saved on the server itself (Cloudinary folder "Unnati Stores/uploads") are skipped.
 */
import "dotenv/config";
import { promises as fs, createWriteStream } from "fs";
import path from "path";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import cloudinary from "../config/cloudinary";

const PUBLIC_ROOT = path.join(path.resolve(process.env.UPLOAD_STORAGE_ROOT || "/var/www/uploads"), "cloudinary");
const PRIVATE_ROOT = path.resolve(process.env.CLOUDINARY_PRIVATE_BACKUP_DIR || "/var/backups/cloudinary-private");
const SKIP_PREFIX = "Unnati Stores/uploads/";
const CONCURRENCY = 6;

type Resource = {
  public_id: string;
  format?: string;
  resource_type: "image" | "video" | "raw";
  type: string;
  bytes: number;
  secure_url: string;
};

const stats = { seen: 0, copied: 0, skipped: 0, failed: 0, bytes: 0 };

function targetPath(r: Resource): string | null {
  const name = r.format && !r.public_id.toLowerCase().endsWith(`.${r.format.toLowerCase()}`) ? `${r.public_id}.${r.format}` : r.public_id;
  const base = r.type === "upload" ? path.join(PUBLIC_ROOT, r.resource_type) : path.join(PRIVATE_ROOT, r.type, r.resource_type);
  const abs = path.resolve(base, name);
  // Never write outside the target folder
  return abs.startsWith(base + path.sep) ? abs : null;
}

function downloadUrl(r: Resource): string {
  if (r.type === "upload") return r.secure_url;
  // Private / authenticated files: a signed download link (valid one hour)
  return cloudinary.utils.private_download_url(r.public_id, r.format || "", {
    resource_type: r.resource_type,
    type: r.type,
    expires_at: Math.round(Date.now() / 1000) + 3600,
  });
}

async function copyOne(r: Resource) {
  stats.seen++;
  if (r.public_id.startsWith(SKIP_PREFIX)) {
    stats.skipped++;
    return;
  }
  const dest = targetPath(r);
  if (!dest) {
    stats.failed++;
    console.warn(`Skipped (unsafe name): ${r.public_id}`);
    return;
  }
  const existing = await fs.stat(dest).catch(() => null);
  if (existing && (!r.bytes || existing.size === r.bytes)) {
    stats.skipped++;
    return;
  }
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(downloadUrl(r));
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      await fs.mkdir(path.dirname(dest), { recursive: true });
      const tmp = `${dest}.part`;
      await pipeline(Readable.fromWeb(res.body as any), createWriteStream(tmp, { mode: r.type === "upload" ? 0o644 : 0o600 }));
      await fs.rename(tmp, dest);
      const size = (await fs.stat(dest)).size;
      stats.copied++;
      stats.bytes += size;
      return;
    } catch (err: any) {
      if (attempt === 3) {
        stats.failed++;
        console.warn(`Failed: ${r.type}/${r.resource_type}/${r.public_id}: ${err?.message || err}`);
      } else {
        await new Promise((ok) => setTimeout(ok, 1500 * attempt));
      }
    }
  }
}

async function listAll(resourceType: "image" | "video" | "raw", type: string): Promise<Resource[]> {
  const out: Resource[] = [];
  let next_cursor: string | undefined;
  do {
    const page: any = await cloudinary.api.resources({ resource_type: resourceType, type, max_results: 500, next_cursor });
    out.push(...(page.resources || []));
    next_cursor = page.next_cursor;
  } while (next_cursor);
  return out;
}

async function main() {
  if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
    console.error("Cloudinary is not configured (CLOUDINARY_* in .env)");
    process.exit(1);
  }
  const started = Date.now();
  for (const resourceType of ["image", "video", "raw"] as const) {
    for (const type of ["upload", "authenticated", "private"]) {
      let list: Resource[];
      try {
        list = await listAll(resourceType, type);
      } catch (err: any) {
        console.warn(`Could not list ${type}/${resourceType}: ${err?.error?.message || err?.message || err}`);
        continue;
      }
      if (!list.length) continue;
      console.log(`${type}/${resourceType}: ${list.length} file(s)`);
      let i = 0;
      await Promise.all(
        Array.from({ length: CONCURRENCY }, async () => {
          while (i < list.length) await copyOne(list[i++]);
        })
      );
    }
  }
  const mb = (stats.bytes / 1024 / 1024).toFixed(1);
  console.log(
    `Done in ${Math.round((Date.now() - started) / 1000)}s: ${stats.seen} on Cloudinary, ${stats.copied} copied (${mb} MB), ` +
      `${stats.skipped} already there, ${stats.failed} failed`
  );
  process.exit(stats.failed ? 2 : 0);
}

main().catch((err) => {
  console.error("Mirror failed:", err?.error?.message || err?.message || err);
  process.exit(1);
});
