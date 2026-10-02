import { mkdir, writeFile } from "fs/promises";
import { join } from "path";
import { randomBytes } from "crypto";

import { NextRequest, NextResponse } from "next/server";
import sharp from "sharp";

import { getCurrentUser } from "@/lib/auth";

const MAX_SIZE_BYTES = 15 * 1024 * 1024; // 15 MB (avant conversion)

export async function POST(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  }

  const formData = await request.formData();
  const file = formData.get("file");

  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json({ error: "Fichier manquant." }, { status: 400 });
  }

  if (!file.type.startsWith("image/")) {
    return NextResponse.json({ error: "Le fichier doit être une image." }, { status: 400 });
  }

  if (file.size > MAX_SIZE_BYTES) {
    return NextResponse.json({ error: "Fichier trop lourd (max 15 Mo)." }, { status: 400 });
  }

  // Convertit n'importe quel format d'image en WebP pour accepter tous les formats sources.
  let buffer: Buffer;
  try {
    buffer = await sharp(Buffer.from(await file.arrayBuffer()))
      .rotate()
      .webp({ quality: 85 })
      .toBuffer();
  } catch {
    return NextResponse.json(
      { error: "Format d'image non reconnu. Essaie un JPG, PNG, WebP ou HEIC." },
      { status: 400 },
    );
  }

  const fileName = `${randomBytes(12).toString("hex")}.webp`;
  const uploadDir = join(process.cwd(), "public", "uploads", "covers");
  const filePath = join(uploadDir, fileName);

  await mkdir(uploadDir, { recursive: true });
  await writeFile(filePath, buffer);

  return NextResponse.json({ url: `/uploads/covers/${fileName}` });
}

