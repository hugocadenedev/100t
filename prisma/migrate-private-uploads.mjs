/**
 * Déplace les fichiers privés (PDF de programmes, ebooks, diplômes) de public/uploads
 * vers storage/uploads, hors de portée du service statique de Next.js.
 *
 * Sans danger à relancer : un fichier déjà présent à destination n'est jamais écrasé.
 * Les URL en base (/uploads/<dossier>/<fichier>) ne changent pas.
 *
 * Usage : node prisma/migrate-private-uploads.mjs
 */
import { copyFile, mkdir, readdir, rename, stat, unlink } from "node:fs/promises";
import path from "node:path";

const PRIVATE_FOLDERS = ["pdfs", "programs", "nutrition-ebooks", "diplomas"];
const root = process.cwd();

let moved = 0;
let skipped = 0;

for (const folder of PRIVATE_FOLDERS) {
  const sourceDir = path.join(root, "public", "uploads", folder);
  const targetDir = path.join(root, "storage", "uploads", folder);

  let entries;
  try {
    entries = await readdir(sourceDir, { withFileTypes: true });
  } catch {
    continue; // pas de dossier public pour ce type
  }

  await mkdir(targetDir, { recursive: true });

  for (const entry of entries) {
    if (!entry.isFile()) continue;

    const source = path.join(sourceDir, entry.name);
    const target = path.join(targetDir, entry.name);

    const exists = await stat(target).then(() => true, () => false);
    if (exists) {
      console.warn(`Déjà présent, laissé en place : ${folder}/${entry.name}`);
      skipped += 1;
      continue;
    }

    try {
      await rename(source, target);
    } catch {
      // Autre disque : copie puis suppression.
      await copyFile(source, target);
      await unlink(source);
    }
    moved += 1;
  }
}

console.log(`Fichiers privés déplacés vers storage/uploads : ${moved} (laissés en place : ${skipped})`);
