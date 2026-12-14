import cloudinary, { CLOUDINARY_FOLDERS } from "../config/cloudinary";
import { UploadApiErrorResponse } from "cloudinary";
import { promises as fs } from "fs";
import { deleteLocalFile, isLocalPublicId, localUploadsEnabled, saveLocalFile } from "./localUploadStorage";

export interface UploadResult {
  url: string;
  publicId: string;
  secureUrl: string;
  width?: number;
  height?: number;
  format?: string;
  bytes?: number;
}

export interface UploadOptions {
  folder?: string;
  resourceType?: "image" | "raw" | "video" | "auto";
  transformation?: any[];
  overwrite?: boolean;
  invalidate?: boolean;
  /** Helps name the file when saving to the server's disk */
  mimeType?: string;
  fileName?: string;
}

const cloudinaryConfigured = () =>
  Boolean(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET);

/** Where the Cloudinary copy of a file saved on the server lives (same path, so it can be found again) */
const MIRROR_FOLDER = "Unnati Stores/uploads";
const VIDEO_EXT = new Set(["mp4", "webm", "mov"]);
const RAW_EXT = new Set(["pdf", "bin"]);
const mirrorTarget = (localPublicId: string) => {
  const rel = localPublicId.replace(/^local\//, "");
  const slash = rel.lastIndexOf("/");
  const dir = slash >= 0 ? rel.slice(0, slash) : "";
  const file = rel.slice(slash + 1);
  const dot = file.lastIndexOf(".");
  const ext = dot >= 0 ? file.slice(dot + 1).toLowerCase() : "";
  const resourceType: "image" | "video" | "raw" = VIDEO_EXT.has(ext) ? "video" : RAW_EXT.has(ext) || !ext ? "raw" : "image";
  return {
    folder: dir ? `${MIRROR_FOLDER}/${dir}` : MIRROR_FOLDER,
    // Cloudinary keeps the extension in the id of raw files only
    publicIdName: resourceType === "raw" ? file : dot >= 0 ? file.slice(0, dot) : file,
    resourceType,
  };
};

/** Second copy on Cloudinary of a file saved on the server. A failure here never fails the upload. */
async function copyToCloudinary(buffer: Buffer, localPublicId: string): Promise<void> {
  if (!cloudinaryConfigured()) return;
  const t = mirrorTarget(localPublicId);
  try {
    await new Promise<void>((resolve, reject) => {
      cloudinary.uploader
        .upload_stream(
          { folder: t.folder, public_id: t.publicIdName, resource_type: t.resourceType, overwrite: true, timeout: 300000 },
          (error: any) => (error ? reject(error) : resolve())
        )
        .end(buffer);
    });
  } catch (error: any) {
    console.warn(`Cloudinary copy of ${localPublicId} failed (the server copy is saved):`, error?.message || error);
  }
}

async function deleteCloudinaryCopy(localPublicId: string): Promise<void> {
  if (!cloudinaryConfigured()) return;
  const t = mirrorTarget(localPublicId);
  await cloudinary.uploader
    .destroy(`${t.folder}/${t.publicIdName}`, { resource_type: t.resourceType })
    .catch((error: any) => console.warn(`Could not delete Cloudinary copy of ${localPublicId}:`, error?.message || error));
}

// UPLOAD_STORAGE_ROOT set: every upload below is saved on the server's disk (served by Nginx at
// UPLOAD_BASE_URL; that is the address saved) AND copied to Cloudinary, so both always hold it.
// Images already on Cloudinary keep working (scripts/mirrorCloudinaryToUploads copies them down).
const saveLocally = async (buffer: Buffer, options: UploadOptions, defaultFolder: string) => {
  const saved = await saveLocalFile(buffer, { folder: options.folder || defaultFolder, mimeType: options.mimeType, fileName: options.fileName });
  await copyToCloudinary(buffer, saved.publicId);
  return saved;
};

/**
 * Upload a single image to Cloudinary
 */
export async function uploadImage(
  filePath: string,
  options: UploadOptions = {}
): Promise<UploadResult> {
  if (localUploadsEnabled()) {
    return saveLocally(await fs.readFile(filePath), { fileName: filePath, ...options }, CLOUDINARY_FOLDERS.PRODUCTS);
  }
  try {
    const uploadOptions = {
      folder: options.folder || CLOUDINARY_FOLDERS.PRODUCTS,
      resource_type: options.resourceType || "image",
      transformation: options.transformation,
      overwrite: options.overwrite || false,
      invalidate: options.invalidate || true,
      timeout: 120000,
    };

    console.log(`Starting Cloudinary upload to folder: ${uploadOptions.folder}`);
    const result = await cloudinary.uploader.upload(filePath, uploadOptions);
    console.log(`Cloudinary upload successful: ${result.public_id}`);

    return {
      url: result.url,
      publicId: result.public_id,
      secureUrl: result.secure_url,
      width: result.width,
      height: result.height,
      format: result.format,
      bytes: result.bytes,
    };
  } catch (error) {
    const uploadError = error as UploadApiErrorResponse;
    console.error("Cloudinary upload error:", uploadError);
    throw new Error(
      `Cloudinary upload failed: ${uploadError.message || "Unknown error"}`
    );
  }
}

/**
 * Upload multiple images to Cloudinary
 */
export async function uploadMultipleImages(
  filePaths: string[],
  options: UploadOptions = {}
): Promise<UploadResult[]> {
  try {
    const uploadPromises = filePaths.map((filePath) =>
      uploadImage(filePath, options)
    );
    return await Promise.all(uploadPromises);
  } catch (error) {
    throw new Error(`Failed to upload multiple images: ${error}`);
  }
}

/**
 * Upload a document (PDF, image, etc.) to Cloudinary
 */
export async function uploadDocument(
  filePath: string,
  options: UploadOptions = {}
): Promise<UploadResult> {
  if (localUploadsEnabled()) {
    return saveLocally(await fs.readFile(filePath), { fileName: filePath, ...options }, CLOUDINARY_FOLDERS.SELLER_DOCUMENTS);
  }
  try {
    const uploadOptions = {
      folder: options.folder || CLOUDINARY_FOLDERS.SELLER_DOCUMENTS,
      resource_type: options.resourceType || "raw",
      overwrite: options.overwrite || false,
      invalidate: options.invalidate || true,
      timeout: 120000,
    };

    console.log(`Starting Cloudinary document upload to folder: ${uploadOptions.folder}`);
    const result = await cloudinary.uploader.upload(filePath, uploadOptions);
    console.log(`Cloudinary document upload successful: ${result.public_id}`);

    return {
      url: result.url,
      publicId: result.public_id,
      secureUrl: result.secure_url,
      format: result.format,
      bytes: result.bytes,
    };
  } catch (error) {
    const uploadError = error as UploadApiErrorResponse;
    console.error("Cloudinary document upload error:", uploadError);
    throw new Error(
      `Cloudinary document upload failed: ${uploadError.message || "Unknown error"
      }`
    );
  }
}

/**
 * Upload image from buffer (for multer)
 */
export async function uploadImageFromBuffer(
  buffer: Buffer,
  options: UploadOptions = {}
): Promise<UploadResult> {
  if (localUploadsEnabled()) {
    return saveLocally(buffer, options, CLOUDINARY_FOLDERS.PRODUCTS);
  }
  return new Promise((resolve, reject) => {
    const uploadOptions = {
      folder: options.folder || CLOUDINARY_FOLDERS.PRODUCTS,
      resource_type: options.resourceType || "image",
      transformation: options.transformation,
      overwrite: options.overwrite || false,
      invalidate: options.invalidate || true,
      timeout: 120000,
    };

    console.log(`Starting Cloudinary buffer upload to folder: ${uploadOptions.folder}`);
    const uploadStream = cloudinary.uploader.upload_stream(
      uploadOptions,
      (error: any, result: any) => {
        if (error) {
          console.error("Cloudinary buffer upload error:", error);
          reject(new Error(`Cloudinary upload failed: ${error.message}`));
        } else if (result) {
          console.log(`Cloudinary buffer upload successful: ${result.public_id}`);
          resolve({
            url: result.url,
            publicId: result.public_id,
            secureUrl: result.secure_url,
            width: result.width,
            height: result.height,
            format: result.format,
            bytes: result.bytes,
          });
        } else {
          reject(new Error("Cloudinary upload returned no result"));
        }
      }
    );

    uploadStream.end(buffer);
  });
}

/**
 * Upload document from buffer (for multer)
 */
export async function uploadDocumentFromBuffer(
  buffer: Buffer,
  options: UploadOptions = {}
): Promise<UploadResult> {
  if (localUploadsEnabled()) {
    return saveLocally(buffer, options, CLOUDINARY_FOLDERS.SELLER_DOCUMENTS);
  }
  return new Promise((resolve, reject) => {
    const uploadOptions = {
      folder: options.folder || CLOUDINARY_FOLDERS.SELLER_DOCUMENTS,
      resource_type: options.resourceType || "raw",
      overwrite: options.overwrite || false,
      invalidate: options.invalidate || true,
      timeout: 120000,
    };

    console.log(`Starting Cloudinary document buffer upload to folder: ${uploadOptions.folder}`);
    const uploadStream = cloudinary.uploader.upload_stream(
      uploadOptions,
      (error: any, result: any) => {
        if (error) {
          console.error("Cloudinary document buffer upload error:", error);
          reject(
            new Error(`Cloudinary document upload failed: ${error.message}`)
          );
        } else if (result) {
          console.log(`Cloudinary document buffer upload successful: ${result.public_id}`);
          resolve({
            url: result.url,
            publicId: result.public_id,
            secureUrl: result.secure_url,
            format: result.format,
            bytes: result.bytes,
          });
        } else {
          reject(new Error("Cloudinary document upload returned no result"));
        }
      }
    );

    uploadStream.end(buffer);
  });
}

/**
 * Upload video from buffer (for multer)
 */
export async function uploadVideoFromBuffer(
  buffer: Buffer,
  options: UploadOptions = {}
): Promise<UploadResult> {
  if (localUploadsEnabled()) {
    return saveLocally(buffer, options, CLOUDINARY_FOLDERS.PRODUCTS);
  }
  return new Promise((resolve, reject) => {
    const uploadOptions = {
      folder: options.folder || CLOUDINARY_FOLDERS.PRODUCTS,
      resource_type: options.resourceType || "video",
      transformation: options.transformation,
      overwrite: options.overwrite || false,
      invalidate: options.invalidate || true,
      timeout: 300000, // 5 minutes for videos
    };

    console.log(`Starting Cloudinary video buffer upload to folder: ${uploadOptions.folder}`);
    const uploadStream = cloudinary.uploader.upload_stream(
      uploadOptions,
      (error: any, result: any) => {
        if (error) {
          console.error("Cloudinary video buffer upload error:", error);
          reject(new Error(`Cloudinary video upload failed: ${error.message}`));
        } else if (result) {
          console.log(`Cloudinary video buffer upload successful: ${result.public_id}`);
          resolve({
            url: result.url,
            publicId: result.public_id,
            secureUrl: result.secure_url,
            width: result.width,
            height: result.height,
            format: result.format,
            bytes: result.bytes,
          });
        } else {
          reject(new Error("Cloudinary video upload returned no result"));
        }
      }
    );

    uploadStream.end(buffer);
  });
}

/**
 * Delete an image from Cloudinary by public_id
 */
export async function deleteImage(publicId: string): Promise<void> {
  if (isLocalPublicId(publicId)) {
    await Promise.all([deleteLocalFile(publicId), deleteCloudinaryCopy(publicId)]);
    return;
  }
  try {
    await cloudinary.uploader.destroy(publicId);
  } catch (error) {
    const deleteError = error as UploadApiErrorResponse;
    throw new Error(
      `Failed to delete image: ${deleteError.message || "Unknown error"}`
    );
  }
}

/**
 * Delete multiple images from Cloudinary
 */
export async function deleteMultipleImages(publicIds: string[]): Promise<void> {
  const local = publicIds.filter(isLocalPublicId);
  const remote = publicIds.filter((id) => !isLocalPublicId(id));
  await Promise.all(local.flatMap((id) => [deleteLocalFile(id), deleteCloudinaryCopy(id)]));
  if (!remote.length) return;
  try {
    await cloudinary.api.delete_resources(remote);
  } catch (error) {
    throw new Error(`Failed to delete multiple images: ${error}`);
  }
}
