import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";

import { NextRequest, NextResponse } from "next/server";

import { getCurrentUser } from "@/lib/auth";
import { getProgramAccess } from "@/lib/data";
import { prisma } from "@/lib/prisma";
import { existingUploadPath, resolveUploadSegments, type ResolvedUpload } from "@/lib/storage";

const CONTENT_TYPES: Record<string, string> = {
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".mp4": "video/mp4",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".webp": "image/webp",
};

type CurrentUser = Awaited<ReturnType<typeof getCurrentUser>>;

/**
 * Qui peut lire un fichier privé :
 * - PDF de programme (pdfs, programs) : l'admin, le coach propriétaire, et l'abonné qui a accès
 *   au programme, seulement pour les mois déjà débloqués ;
 * - ebook nutrition : l'admin et l'abonné qui a choisi cet ebook ;
 * - diplôme : l'admin et le coach à qui il appartient.
 */
async function canReadPrivateFile(user: CurrentUser, upload: ResolvedUpload) {
  if (!user) return false;
  if (user.role === "ADMIN") return true;

  switch (upload.folder) {
    case "diplomas":
      return user.coachProfile?.diplomaFileUrl === upload.url;

    case "nutrition-ebooks": {
      const owner = await prisma.user.findFirst({
        where: { id: user.id, nutritionEbook: { fileUrl: upload.url } },
        select: { id: true },
      });
      return Boolean(owner);
    }

    case "pdfs": {
      const monthlyPdfs = await prisma.submissionPdf.findMany({
        where: { pdfUrl: upload.url },
        select: { monthNumber: true, submission: { select: { coachId: true, linkedProgramId: true } } },
      });
      for (const pdf of monthlyPdfs) {
        if (user.coachProfile?.id === pdf.submission.coachId) return true;
        if (!pdf.submission.linkedProgramId) continue;
        const access = await getProgramAccess(user, pdf.submission.linkedProgramId);
        if (access?.canAccess && (access.unlockedMonths === null || pdf.monthNumber <= access.unlockedMonths)) {
          return true;
        }
      }
      return false;
    }

    case "programs": {
      const programs = await prisma.program.findMany({ where: { pdfUrl: upload.url }, select: { id: true } });
      for (const program of programs) {
        const access = await getProgramAccess(user, program.id);
        if (access?.canAccess) return true;
      }
      return false;
    }

    default:
      return false;
  }
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const { path: segments } = await params;
  const upload = resolveUploadSegments(segments);

  if (!upload) {
    return new NextResponse("Fichier introuvable.", { status: 404 });
  }

  if (upload.isPrivate) {
    const user = await getCurrentUser();
    if (!(await canReadPrivateFile(user, upload))) {
      // Même réponse que pour un fichier absent : ne révèle pas qu'il existe.
      return new NextResponse("Fichier introuvable.", { status: 404 });
    }
  }

  const absolutePath = existingUploadPath(upload);
  if (!absolutePath) {
    return new NextResponse("Fichier introuvable.", { status: 404 });
  }

  try {
    const file = await stat(absolutePath);
    if (!file.isFile()) {
      return new NextResponse("Fichier introuvable.", { status: 404 });
    }

    const contentType = CONTENT_TYPES[path.extname(absolutePath).toLowerCase()] ?? "application/octet-stream";
    const range = request.headers.get("range");
    const commonHeaders: Record<string, string> = {
      "Accept-Ranges": "bytes",
      "Content-Type": contentType,
      // Un fichier privé ne doit jamais être gardé par un cache partagé (proxy, CDN).
      "Cache-Control": upload.isPrivate ? "private, no-store" : "public, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    };

    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match) {
        return new NextResponse(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${file.size}` },
        });
      }

      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Number(match[2]) : file.size - 1;

      if (start > end || end >= file.size) {
        return new NextResponse(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${file.size}` },
        });
      }

      const stream = createReadStream(absolutePath, { start, end });
      return new NextResponse(Readable.toWeb(stream) as ReadableStream, {
        status: 206,
        headers: {
          ...commonHeaders,
          "Content-Length": String(end - start + 1),
          "Content-Range": `bytes ${start}-${end}/${file.size}`,
        },
      });
    }

    const stream = createReadStream(absolutePath);
    return new NextResponse(Readable.toWeb(stream) as ReadableStream, {
      headers: {
        ...commonHeaders,
        "Content-Length": String(file.size),
      },
    });
  } catch {
    return new NextResponse("Fichier introuvable.", { status: 404 });
  }
}
