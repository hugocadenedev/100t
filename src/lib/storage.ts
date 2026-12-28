import "server-only";

import { randomUUID } from "node:crypto";
import { copyFile, mkdir, unlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

/**
 * Stockage des fichiers déposés sur la plateforme.
 *
 * Les URL enregistrées en base restent de la forme `/uploads/<dossier>/<fichier>`.
 * - Dossiers publics (images, vidéos) : rangés dans `public/uploads`, visibles par tous.
 * - Dossiers privés (PDF de programmes, ebooks, diplômes) : rangés dans `storage/uploads`,
 *   hors de `public/`, et servis uniquement par la route `/uploads/[...path]` après contrôle d'accès.
 *
 * Toute conversion URL → chemin disque passe par `resolveUpload`, qui refuse les dossiers inconnus
 * et tout nom de fichier capable de sortir de son dossier (`..`, `/`, `\`).
 */

export const PUBLIC_UPLOAD_FOLDERS = ["photos", "covers", "ebook-covers", "video"] as const;
export const PRIVATE_UPLOAD_FOLDERS = ["pdfs", "programs", "nutrition-ebooks", "diplomas"] as const;

export type PublicUploadFolder = (typeof PUBLIC_UPLOAD_FOLDERS)[number];
export type PrivateUploadFolder = (typeof PRIVATE_UPLOAD_FOLDERS)[number];
export type UploadFolder = PublicUploadFolder | PrivateUploadFolder;

const PUBLIC_UPLOAD_ROOT = path.join(process.cwd(), "public", "uploads");
const PRIVATE_UPLOAD_ROOT = path.join(process.cwd(), "storage", "uploads");

export function isPrivateFolder(folder: UploadFolder): folder is PrivateUploadFolder {
  return (PRIVATE_UPLOAD_FOLDERS as readonly string[]).includes(folder);
}

function isKnownFolder(value: string): value is UploadFolder {
  return (
    (PUBLIC_UPLOAD_FOLDERS as readonly string[]).includes(value) ||
    (PRIVATE_UPLOAD_FOLDERS as readonly string[]).includes(value)
  );
}

function isSafeFileName(name: string) {
  return Boolean(name) && name !== "." && name !== ".." && !/[\\/\0]/.test(name) && name.length <= 255;
}

export function uploadDirectory(folder: UploadFolder) {
  return path.join(isPrivateFolder(folder) ? PRIVATE_UPLOAD_ROOT : PUBLIC_UPLOAD_ROOT, folder);
}

function legacyPublicDirectory(folder: UploadFolder) {
  return path.join(PUBLIC_UPLOAD_ROOT, folder);
}

function containedPath(directory: string, fileName: string) {
  const absolutePath = path.resolve(directory, fileName);
  const relative = path.relative(directory, absolutePath);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative) || relative.includes(path.sep)) {
    return null;
  }
  return absolutePath;
}

export type ResolvedUpload = {
  url: string;
  folder: UploadFolder;
  fileName: string;
  isPrivate: boolean;
  /** Chemin où le fichier doit se trouver. */
  absolutePath: string;
  /** Ancien emplacement dans public/ d'un fichier privé, avant la migration vers storage/. */
  legacyPath: string | null;
};

/** Valide une URL `/uploads/<dossier>/<fichier>` et donne son emplacement sur le disque, ou null. */
export function resolveUpload(url: string | null | undefined, allowedFolders?: readonly UploadFolder[]): ResolvedUpload | null {
  if (typeof url !== "string" || !url.startsWith("/uploads/")) {
    return null;
  }

  const segments = url.slice("/uploads/".length).split("/");
  return resolveUploadSegments(segments, allowedFolders);
}

/** Même contrôle, à partir des segments déjà découpés (route `/uploads/[...path]`). */
export function resolveUploadSegments(segments: string[], allowedFolders?: readonly UploadFolder[]): ResolvedUpload | null {
  if (segments.length !== 2) {
    return null;
  }

  const [folder, fileName] = segments;
  if (!isKnownFolder(folder) || !isSafeFileName(fileName)) {
    return null;
  }
  if (allowedFolders && !allowedFolders.includes(folder)) {
    return null;
  }

  const absolutePath = containedPath(uploadDirectory(folder), fileName);
  if (!absolutePath) {
    return null;
  }

  const isPrivate = isPrivateFolder(folder);
  return {
    url: `/uploads/${folder}/${fileName}`,
    folder,
    fileName,
    isPrivate,
    absolutePath,
    legacyPath: isPrivate ? containedPath(legacyPublicDirectory(folder), fileName) : null,
  };
}

/** Chemin réel d'un fichier existant : l'emplacement attendu, ou l'ancien emplacement public. */
export function existingUploadPath(upload: ResolvedUpload) {
  if (existsSync(upload.absolutePath)) return upload.absolutePath;
  if (upload.legacyPath && existsSync(upload.legacyPath)) return upload.legacyPath;
  return null;
}

/** Enregistre un fichier sous un nom aléatoire et renvoie son URL. */
export async function saveUpload(folder: UploadFolder, buffer: Buffer, extension: string) {
  const directory = uploadDirectory(folder);
  await mkdir(directory, { recursive: true });
  const fileName = `${Date.now()}-${randomUUID()}.${extension.replace(/^\./, "")}`;
  await writeFile(path.join(directory, fileName), buffer);
  return { fileName, url: `/uploads/${folder}/${fileName}` };
}

/** Supprime le fichier d'une URL d'upload valide ; ignore les URL externes ou invalides et les fichiers absents. */
export async function deleteUpload(url: string | null | undefined, allowedFolders?: readonly UploadFolder[]) {
  const upload = resolveUpload(url, allowedFolders);
  if (!upload) return;

  for (const candidate of [upload.absolutePath, upload.legacyPath]) {
    if (!candidate) continue;
    try {
      await unlink(candidate);
    } catch (error) {
      if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") {
        throw error;
      }
    }
  }
}

/**
 * Copie le fichier d'une URL d'upload sous un nouveau nom, dans le même dossier.
 * Une URL externe (https://…) est renvoyée telle quelle ; une URL d'upload invalide renvoie null.
 */
export async function duplicateUpload(url: string, allowedFolders: readonly UploadFolder[]): Promise<string | null> {
  if (/^https?:\/\//i.test(url)) {
    return url;
  }

  const upload = resolveUpload(url, allowedFolders);
  if (!upload) return null;

  const source = existingUploadPath(upload);
  if (!source) {
    throw new Error("Un fichier du dépôt d'origine est introuvable sur le serveur. Ré-importe-le avant de modifier ce programme.");
  }

  const directory = uploadDirectory(upload.folder);
  await mkdir(directory, { recursive: true });
  const extension = path.extname(upload.fileName) || ".pdf";
  const fileName = `${Date.now()}-${randomUUID()}${extension}`;
  await copyFile(source, path.join(directory, fileName));
  return `/uploads/${upload.folder}/${fileName}`;
}

/** Vérifie la signature réelle d'un fichier, sans se fier au nom ni au type annoncé par le navigateur. */
export function isPdfBuffer(buffer: Buffer) {
  return buffer.length >= 5 && buffer.subarray(0, 5).toString("latin1") === "%PDF-";
}

export function detectImageExtension(buffer: Buffer): "jpg" | "png" | "webp" | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpg";
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString("latin1") === "RIFF" && buffer.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  return null;
}
