import { NextRequest, NextResponse } from "next/server";

import { clientIp, rateLimit } from "@/lib/rate-limit";
import { detectImageExtension, isPdfBuffer, saveUpload } from "@/lib/storage";

const MAX_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

// Cette route reste ouverte sans connexion : le diplôme est envoyé pendant l'inscription coach,
// avant que le compte existe. Elle est donc bornée : débit limité par adresse, type vérifié sur
// le contenu réel du fichier, extension imposée, et stockage privé (lisible par l'admin uniquement).
export async function POST(request: NextRequest) {
  if (!rateLimit(`diploma:${clientIp(request.headers)}`, 10, 60 * 60 * 1000)) {
    return NextResponse.json({ error: "Trop d'envois. Réessaie dans une heure." }, { status: 429 });
  }

  const formData = await request.formData();
  const file = formData.get("file");

  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json({ error: "Fichier manquant." }, { status: 400 });
  }

  if (file.size > MAX_SIZE_BYTES) {
    return NextResponse.json({ error: "Fichier trop lourd (max 5 Mo)." }, { status: 400 });
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const extension = isPdfBuffer(buffer) ? "pdf" : detectImageExtension(buffer);

  if (!extension) {
    return NextResponse.json(
      { error: "Format non supporté. Utilise PDF, JPG ou PNG." },
      { status: 400 },
    );
  }

  const { url } = await saveUpload("diplomas", buffer, extension);
  return NextResponse.json({ url });
}
