import { BadRequestException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import * as path from 'path';

export const MAX_SIZE = 2 * 1024 * 1024; // 2 MB

type FilterCallback = (error: Error | null, accept: boolean) => void;

// Lapis 2: cek mimetype yang dikirim client (bisa dipalsukan, makanya ada lapis 3).
const mimeFilter =
  (allowed: string[], message: string) =>
  (_req: unknown, file: { mimetype: string }, cb: FilterCallback) =>
    allowed.includes(file.mimetype) ? cb(null, true) : cb(new BadRequestException(message), false);

// Lapis 1: limits.fileSize. Multer melempar LIMIT_FILE_SIZE, lalu Nest mengubahnya jadi 413.
// Tanpa opsi storage, multer menyimpan file di memory (file.buffer),
// jadi file baru ditulis ke disk setelah lolos semua cek.
export const imageUpload = {
  limits: { fileSize: MAX_SIZE },
  fileFilter: mimeFilter(['image/jpeg', 'image/png'], 'Foto harus JPG atau PNG'),
};

export const pdfUpload = {
  limits: { fileSize: MAX_SIZE },
  fileFilter: mimeFilter(['application/pdf'], 'Surat harus PDF'),
};

// Lapis 3: cek isi file (magic bytes), bukan cuma mimetype.
const SIGNATURES = {
  pdf: [0x25, 0x50, 0x44, 0x46], // %PDF
  png: [0x89, 0x50, 0x4e, 0x47],
  jpg: [0xff, 0xd8, 0xff],
} as const;

export function matches(buf: Buffer, kind: keyof typeof SIGNATURES) {
  return SIGNATURES[kind].every((byte, i) => buf[i] === byte);
}

export function uploadDir(sub: 'rooms' | 'letters') {
  return path.resolve(process.env.UPLOAD_DIR ?? 'uploads', sub);
}

// Nama file selalu UUID: tidak bisa ditebak dan aman dari path traversal (../../).
export async function saveFile(buf: Buffer, dir: string, ext: string) {
  const name = `${randomUUID()}.${ext}`;
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, name), buf);
  return name;
}