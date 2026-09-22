import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";

import { NextRequest, NextResponse } from "next/server";

const UPLOADS_DIRECTORY = path.join(process.cwd(), "public", "uploads");

const CONTENT_TYPES: Record<string, string> = {
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".mp4": "video/mp4",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".webp": "image/webp",
};

function resolveUploadPath(segments: string[]) {
  const absolutePath = path.resolve(UPLOADS_DIRECTORY, ...segments);
  const relativePath = path.relative(UPLOADS_DIRECTORY, absolutePath);

  if (!segments.length || relativePath.startsWith("..") || path.isAbsolute(relativePath)) {
    return null;
  }

  return absolutePath;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const { path: segments } = await params;
  const absolutePath = resolveUploadPath(segments);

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
    const commonHeaders = {
      "Accept-Ranges": "bytes",
      "Content-Type": contentType,
      "Cache-Control": "public, max-age=3600",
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