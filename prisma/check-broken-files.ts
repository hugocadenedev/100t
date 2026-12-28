/**
 * Diagnostic : liste tous les fichiers référencés en base (PDF, images, diplômes)
 * dont le fichier physique est introuvable sur le disque (public/...).
 * Ne modifie rien, affiche juste un rapport pour savoir précisément quoi re-uploader.
 *
 * Usage : npx tsx prisma/check-broken-files.ts
 */
import { existsSync } from "node:fs";
import path from "node:path";

import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const PUBLIC_DIR = path.join(process.cwd(), "public");
// Fichiers privés (PDF, ebooks, diplômes) : rangés hors de public/, voir src/lib/storage.ts
const STORAGE_DIR = path.join(process.cwd(), "storage");

function fileExists(publicUrl: string | null | undefined) {
  if (!publicUrl) return true; // pas de fichier référencé, rien à vérifier
  if (/^https?:\/\//i.test(publicUrl)) return true; // image externe
  const relative = publicUrl.replace(/^\//, "");
  return existsSync(path.join(PUBLIC_DIR, relative)) || existsSync(path.join(STORAGE_DIR, relative));
}

async function main() {
  const broken: Array<{ source: string; id: string; label: string; url: string }> = [];

  const programs = await prisma.program.findMany({
    select: { id: true, title: true, pdfUrl: true, coverImage: true },
  });
  for (const p of programs) {
    if (!fileExists(p.pdfUrl)) broken.push({ source: "Program.pdfUrl", id: p.id, label: p.title, url: p.pdfUrl! });
    if (!fileExists(p.coverImage)) broken.push({ source: "Program.coverImage", id: p.id, label: p.title, url: p.coverImage! });
  }

  const submissionPdfs = await prisma.submissionPdf.findMany({
    select: { id: true, monthNumber: true, pdfUrl: true, submissionId: true },
  });
  for (const s of submissionPdfs) {
    if (!fileExists(s.pdfUrl)) {
      broken.push({ source: "SubmissionPdf.pdfUrl", id: s.id, label: `Mois ${s.monthNumber} (${s.submissionId})`, url: s.pdfUrl });
    }
  }

  const submissions = await prisma.programSubmission.findMany({
    select: { id: true, title: true, coverImageUrl: true },
  });
  for (const s of submissions) {
    if (!fileExists(s.coverImageUrl)) {
      broken.push({ source: "ProgramSubmission.coverImageUrl", id: s.id, label: s.title, url: s.coverImageUrl! });
    }
  }

  const ebooks = await prisma.nutritionEbook.findMany({
    select: { id: true, title: true, fileUrl: true, coverImageUrl: true },
  });
  for (const e of ebooks) {
    if (!fileExists(e.fileUrl)) broken.push({ source: "NutritionEbook.fileUrl", id: e.id, label: e.title, url: e.fileUrl });
    if (!fileExists(e.coverImageUrl)) broken.push({ source: "NutritionEbook.coverImageUrl", id: e.id, label: e.title, url: e.coverImageUrl! });
  }

  const coaches = await prisma.coachProfile.findMany({
    select: {
      id: true,
      photoUrl: true,
      coverImageUrl: true,
      diplomaFileUrl: true,
      user: { select: { firstName: true, lastName: true } },
    },
  });
  for (const c of coaches) {
    const label = [c.user.firstName, c.user.lastName].filter(Boolean).join(" ") || c.id;
    if (!fileExists(c.photoUrl)) broken.push({ source: "CoachProfile.photoUrl", id: c.id, label, url: c.photoUrl! });
    if (!fileExists(c.coverImageUrl)) broken.push({ source: "CoachProfile.coverImageUrl", id: c.id, label, url: c.coverImageUrl! });
    if (!fileExists(c.diplomaFileUrl)) broken.push({ source: "CoachProfile.diplomaFileUrl", id: c.id, label, url: c.diplomaFileUrl! });
  }

  if (!broken.length) {
    console.log("✅ Aucun fichier cassé détecté. Tous les fichiers référencés en base existent sur le disque.");
  } else {
    console.log(`❌ ${broken.length} référence(s) cassée(s) trouvée(s) :\n`);
    for (const b of broken) {
      console.log(`- [${b.source}] id=${b.id} "${b.label}" -> ${b.url}`);
    }
  }

  await prisma.$disconnect();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
