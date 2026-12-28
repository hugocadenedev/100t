import { revalidatePath } from "next/cache";
import { NextRequest, NextResponse } from "next/server";

import { getCurrentUser } from "@/lib/auth";
import { CoachApplicationStatus, Role } from "@/lib/domain";
import { prisma } from "@/lib/prisma";
import { deleteUpload, isPdfBuffer, saveUpload } from "@/lib/storage";

const MAX_PDF_BYTES = 190 * 1024 * 1024; // 190 MB

export async function POST(request: NextRequest) {
  // Auth
  const user = await getCurrentUser();
  if (!user || user.role !== Role.COACH || !user.coachProfile) {
    return NextResponse.json({ error: "Non autorisé." }, { status: 401 });
  }
  if (user.coachProfile.approvalStatus !== CoachApplicationStatus.APPROVED) {
    return NextResponse.json({ error: "Compte coach non approuvé." }, { status: 403 });
  }

  const formData = await request.formData();
  const file = formData.get("file");
  const submissionId = formData.get("submissionId");
  const monthNumberRaw = formData.get("monthNumber");
  const label = (formData.get("label") as string | null)?.trim() || null;

  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json({ error: "Fichier PDF manquant." }, { status: 400 });
  }
  if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
    return NextResponse.json({ error: "Le fichier doit être un PDF." }, { status: 400 });
  }
  if (file.size > MAX_PDF_BYTES) {
    return NextResponse.json({ error: "Le PDF dépasse la limite de 190 Mo." }, { status: 400 });
  }
  if (!submissionId || typeof submissionId !== "string") {
    return NextResponse.json({ error: "Identifiant du dépôt manquant." }, { status: 400 });
  }
  const monthNumber = Number(monthNumberRaw);
  if (!Number.isInteger(monthNumber) || monthNumber < 1) {
    return NextResponse.json({ error: "Numéro de mois invalide." }, { status: 400 });
  }

  // Verify ownership
  const submission = await prisma.programSubmission.findFirst({
    where: { id: submissionId, coachId: user.coachProfile.id },
    select: { id: true, durationMonths: true, status: true },
  });
  if (!submission) {
    return NextResponse.json({ error: "Dépôt introuvable." }, { status: 404 });
  }
  if (monthNumber > submission.durationMonths) {
    return NextResponse.json(
      { error: `Ce programme ne dure que ${submission.durationMonths} mois.` },
      { status: 400 },
    );
  }

  // Save file (stockage privé : servi uniquement aux personnes qui ont accès au programme)
  const buffer = Buffer.from(await file.arrayBuffer());
  if (!isPdfBuffer(buffer)) {
    return NextResponse.json({ error: "Le fichier n'est pas un PDF valide." }, { status: 400 });
  }
  const { url: pdfUrl } = await saveUpload("pdfs", buffer, "pdf");

  const previousPdf = await prisma.submissionPdf.findUnique({
    where: { submissionId_monthNumber: { submissionId, monthNumber } },
    select: { pdfUrl: true },
  });

  // Save to DB
  await prisma.submissionPdf.upsert({
    where: { submissionId_monthNumber: { submissionId, monthNumber } },
    update: { pdfUrl, label },
    create: { submissionId, monthNumber, pdfUrl, label: label ?? null },
  });

  if (previousPdf && previousPdf.pdfUrl !== pdfUrl) {
    await deleteUpload(previousPdf.pdfUrl, ["pdfs"]).catch(() => undefined);
  }

  // Si le programme est approuvé mais qu'il manque encore des PDFs, le repasser en validation
  if (submission.status === "APPROVED") {
    const pdfCount = await prisma.submissionPdf.count({ where: { submissionId } });
    if (pdfCount < submission.durationMonths) {
      await prisma.programSubmission.update({
        where: { id: submissionId },
        data: { status: "PENDING" },
      });
    }
  }

  revalidatePath("/coach-studio");
  revalidatePath("/admin");
  return NextResponse.json({ url: pdfUrl });
}
