import { promises as fs } from "fs";
import path from "path";
import crypto from "crypto";

/**
 * Files saved on the server's own disk instead of Cloudinary.
 * On when UPLOAD_STORAGE_ROOT is set (e.g. /var/www/uploads); Nginx serves that folder at
 * UPLOAD_BASE_URL (e.g. https://example.com/uploads), so the API never streams images itself.
 */
export const LOCAL_PREFIX = "local/";

export const localUploadsEnabled = (): boolean => Boolean(process.env.UPLOAD_STORAGE_ROOT?.trim());

const root = () => path.resolve(process.env.UPLOAD_STORAGE_ROOT!.trim());

const baseUrl = () => {
  const configured = process.env.UPLOAD_BASE_URL?.trim();
  return (configured || "/uploads").replace(/\/+$/, "");
};

const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "image/avif": "avif",
  "application/pdf": "pdf",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
};

/** File type from its first bytes (callers often only have the buffer) */
function sniffExtension(buffer: Buffer): string | null {
  if (buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpg";
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "webp";
  if (buffer.toString("ascii", 0, 3) === "GIF") return "gif";
  if (buffer.toString("ascii", 0, 4) === "%PDF") return "pdf";
  if (buffer.toString("ascii", 4, 8) === "ftyp") {
    const brand = buffer.toString("ascii", 8, 12);
    if (brand.startsWith("avi")) return "avif";
    if (brand === "qt  ") return "mov";
    return "mp4";
  }
  if (buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) return "webm";
  const head = buffer.toString("utf8", 0, Math.min(buffer.length, 256)).trimStart().toLowerCase();
  if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) return "svg";
  return null;
}

/** "Unnati Stores/products/gallery" -> "products/gallery" (safe folder names only) */
function folderPath(folder?: string): string {
  const parts = String(folder || "misc")
    .split("/")
    .map((p) => p.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, ""))
    .filter(Boolean);
  if (parts[0] === "unnati-stores") parts.shift();
  return parts.length ? parts.join("/") : "misc";
}

export interface LocalSaveResult {
  url: string;
  publicId: string;
  secureUrl: string;
  format: string;
  bytes: number;
}

export async function saveLocalFile(
  buffer: Buffer,
  opts: { folder?: string; mimeType?: string; fileName?: string } = {}
): Promise<LocalSaveResult> {
  const ext =
    sniffExtension(buffer) ||
    (opts.mimeType && EXT_BY_MIME[opts.mimeType.toLowerCase()]) ||
    (opts.fileName && path.extname(opts.fileName).slice(1).toLowerCase().replace(/[^a-z0-9]/g, "")) ||
    "bin";
  const relDir = folderPath(opts.folder);
  const name = `${Date.now()}-${crypto.randomBytes(8).toString("hex")}.${ext}`;
  const absDir = path.join(root(), relDir);
  await fs.mkdir(absDir, { recursive: true });
  await fs.writeFile(path.join(absDir, name), buffer, { mode: 0o644 });
  const rel = `${relDir}/${name}`;
  const url = `${baseUrl()}/${rel}`;
  return { url, secureUrl: url, publicId: `${LOCAL_PREFIX}${rel}`, format: ext, bytes: buffer.length };
}

export const isLocalPublicId = (publicId?: string | null): boolean =>
  typeof publicId === "string" && publicId.startsWith(LOCAL_PREFIX);

export async function deleteLocalFile(publicId: string): Promise<void> {
  if (!isLocalPublicId(publicId) || !localUploadsEnabled()) return;
  const abs = path.resolve(root(), publicId.slice(LOCAL_PREFIX.length));
  // Never outside the uploads folder
  if (!abs.startsWith(root() + path.sep)) return;
  await fs.unlink(abs).catch((err: any) => {
    if (err?.code !== "ENOENT") throw err;
  });
}
