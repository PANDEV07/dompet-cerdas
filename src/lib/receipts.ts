export const RECEIPT_BUCKET = "transaction-receipts";
export const RECEIPT_MAX_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB (5,242,880 bytes)
export const RECEIPT_SIGNED_URL_TTL_SECONDS = 120;

export const ALLOWED_RECEIPT_EXTENSIONS = ["jpg", "jpeg", "png", "pdf"] as const;
export type ReceiptExtension = (typeof ALLOWED_RECEIPT_EXTENSIONS)[number];

export const ALLOWED_RECEIPT_MIME_TYPES = ["image/jpeg", "image/png", "application/pdf"] as const;
export type ReceiptMimeType = (typeof ALLOWED_RECEIPT_MIME_TYPES)[number];

const EXTENSION_TO_MIME: Record<ReceiptExtension, ReceiptMimeType> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  pdf: "application/pdf",
};

const UUID_REGEX = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

export interface ValidatedReceiptFile {
  extension: ReceiptExtension;
  mimeType: ReceiptMimeType;
  size: number;
}

/** Format byte size into human-readable KB / MB string. */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2).replace(".", ",")} MB`;
}

/** Extract lowercase file extension (without leading dot), or empty string. */
export function getFileExtension(fileName: string): string {
  const trimmed = fileName.trim();
  const lastDot = trimmed.lastIndexOf(".");
  if (lastDot <= 0 || lastDot === trimmed.length - 1) return "";
  return trimmed.slice(lastDot + 1).toLowerCase();
}

/** Detect receipt file MIME type strictly from leading magic bytes. */
export function detectReceiptMimeFromBytes(bytes: Uint8Array): ReceiptMimeType | null {
  // JPEG: FF D8 FF
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  // PNG: 89 50 4E 47
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }
  // PDF: %PDF- (25 50 44 46 2D)
  if (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return "application/pdf";
  }
  return null;
}

async function readFileHeaderBytes(file: File, length = 8): Promise<Uint8Array> {
  const slice = file.slice(0, length);
  if (typeof slice.arrayBuffer === "function") {
    const buffer = await slice.arrayBuffer();
    return new Uint8Array(buffer);
  }
  if (typeof FileReader !== "undefined") {
    const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error ?? new Error("Gagal membaca isi file."));
      reader.readAsArrayBuffer(slice);
    });
    return new Uint8Array(buffer);
  }
  throw new Error("Lingkungan browser tidak mendukung pembacaan file.");
}

/**
 * Validate a receipt file using extension, MIME type, byte size, and magic bytes.
 * Never trusts file.name extension or file.type alone.
 */
export async function validateReceiptFile(file: File): Promise<ValidatedReceiptFile> {
  if (!file || typeof file.size !== "number" || file.size <= 0) {
    throw new Error("File nota tidak boleh kosong.");
  }

  if (file.size > RECEIPT_MAX_SIZE_BYTES) {
    throw new Error("Ukuran file nota maksimal 5 MB.");
  }

  const ext = getFileExtension(file.name);
  if (!(ALLOWED_RECEIPT_EXTENSIONS as readonly string[]).includes(ext)) {
    throw new Error("Format file tidak didukung. Gunakan JPG, JPEG, PNG, atau PDF.");
  }
  const extension = ext as ReceiptExtension;
  const expectedMime = EXTENSION_TO_MIME[extension];

  const declaredMime = (file.type || "").toLowerCase().trim();
  if (
    !declaredMime ||
    !(ALLOWED_RECEIPT_MIME_TYPES as readonly string[]).includes(declaredMime) ||
    declaredMime !== expectedMime
  ) {
    throw new Error(
      "Tipe MIME file tidak sesuai. Gunakan file JPG, JPEG, PNG, atau PDF yang valid.",
    );
  }

  const headerBytes = await readFileHeaderBytes(file, 8);
  const detectedMime = detectReceiptMimeFromBytes(headerBytes);
  if (!detectedMime || detectedMime !== expectedMime || detectedMime !== declaredMime) {
    throw new Error("Isi file tidak cocok dengan format JPG, PNG, atau PDF yang valid.");
  }

  return {
    extension,
    mimeType: expectedMime,
    size: file.size,
  };
}

function generateUuidV4(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Build isolated storage object path `{user_id}/{uuid}.{ext}`. */
export function buildReceiptStoragePath(userId: string, extension: ReceiptExtension): string {
  const cleanUserId = userId.trim();
  if (
    !cleanUserId ||
    cleanUserId.includes("/") ||
    cleanUserId.includes("\\") ||
    cleanUserId.includes("..")
  ) {
    throw new Error("ID pengguna tidak valid untuk penyimpanan nota.");
  }
  return `${cleanUserId}/${generateUuidV4()}.${extension}`;
}

/** Verify that a receipt storage path strictly belongs to the active userId folder. */
export function assertReceiptPathOwnedByUser(receiptPath: string, userId: string): void {
  const cleanUserId = userId.trim();
  if (!receiptPath || !cleanUserId || receiptPath.includes("..") || receiptPath.includes("\\")) {
    throw new Error("Anda tidak memiliki izin untuk mengakses nota ini.");
  }

  const parts = receiptPath.split("/");
  if (parts.length !== 2 || parts[0] !== cleanUserId) {
    throw new Error("Anda tidak memiliki izin untuk mengakses nota ini.");
  }

  const fileName = parts[1] ?? "";
  const ext = getFileExtension(fileName);
  const baseName = ext ? fileName.slice(0, -(ext.length + 1)) : "";
  if (
    !(ALLOWED_RECEIPT_EXTENSIONS as readonly string[]).includes(ext) ||
    !UUID_REGEX.test(baseName)
  ) {
    throw new Error("Path nota tidak valid.");
  }
}

export function isReceiptPdf(mimeType?: string | null, receiptPath?: string | null): boolean {
  if (mimeType?.toLowerCase() === "application/pdf") return true;
  if (receiptPath && getFileExtension(receiptPath) === "pdf") return true;
  return false;
}

export function isReceiptImage(mimeType?: string | null, receiptPath?: string | null): boolean {
  const mime = mimeType?.toLowerCase();
  if (mime === "image/jpeg" || mime === "image/png") return true;
  const ext = receiptPath ? getFileExtension(receiptPath) : "";
  return ext === "jpg" || ext === "jpeg" || ext === "png";
}
