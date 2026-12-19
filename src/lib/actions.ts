"use server";

import { randomUUID } from "node:crypto";
import { appendFile, copyFile, mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Resend } from "resend";
import sharp from "sharp";

import {
  createPasswordResetToken,
  createUserSession,
  destroySession,
  getCurrentUser,
  hashPassword,
  verifyPassword,
} from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { CoachApplicationStatus, Difficulty, PLAN_MONTHLY_LIMIT, PLATFORM_MONTHLY_PRICE, Role, type RoleValue } from "@/lib/domain";
import {
  adminCoachApplicationReviewSchema,
  adminPdfProgramSchema,
  adminPromoCodeSchema,
  adminProgramSubmissionReviewSchema,
  adminUserRoleSchema,
  coachProfileSchema,
  contactMessageSchema,
  forgotPasswordSchema,
  initialActionState,
  loginSchema,
  programSchema,
  programSubmissionSchema,
  registerSchema,
  resetPasswordSchema,
  type ActionState,
  workoutSessionSchema,
} from "@/lib/validations";
import { pickPublishedSubmission, slugify } from "@/lib/utils";
import { stripe } from "@/lib/stripe";
import { getNutritionEbooks } from "@/lib/data";

async function createUniqueSlug(baseValue: string, excludeCoachId?: string) {
  const baseSlug = slugify(baseValue) || "coach-100t";
  let candidate = baseSlug;
  let index = 1;

  while (true) {
    const existing = await prisma.coachProfile.findFirst({
      where: {
        slug: candidate,
        ...(excludeCoachId ? { id: { not: excludeCoachId } } : {}),
      },
      select: {
        id: true,
      },
    });

    if (!existing) {
      return candidate;
    }

    index += 1;
    candidate = `${baseSlug}-${index}`;
  }
}

function messageFromError(error: unknown) {
  return error instanceof Error ? error.message : "Une erreur inattendue est survenue.";
}

function normalizeOptionalString(value?: string | null) {
  const normalized = value?.trim();
  return normalized ? normalized : null;
}

function parsePromoValidUntil(value?: string) {
  if (!value) return null;
  const date = new Date(`${value}T23:59:59.999Z`);
  if (Number.isNaN(date.getTime())) {
    throw new Error("Date de validité invalide.");
  }
  return date;
}

export async function adminSavePromoCodeAction(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    await requireAdminUser();

    const parsed = adminPromoCodeSchema.safeParse({
      promoCodeId: formData.get("promoCodeId") || undefined,
      code: formData.get("code"),
      amountOffEuros: formData.get("amountOffEuros"),
      eligiblePlans: formData.getAll("eligiblePlans"),
      validUntil: formData.get("validUntil") || undefined,
    });

    if (!parsed.success) {
      return { status: "error", message: parsed.error.issues[0]?.message ?? "Code promo invalide." };
    }

    const code = parsed.data.code.toUpperCase();
    const amountOff = Math.round(parsed.data.amountOffEuros * 100);
    const validUntil = parsePromoValidUntil(parsed.data.validUntil);
    const existing = parsed.data.promoCodeId
      ? await prisma.promoCode.findUnique({ where: { id: parsed.data.promoCodeId } })
      : null;

    const duplicate = await prisma.promoCode.findFirst({
      where: { code, ...(existing ? { id: { not: existing.id } } : {}) },
      select: { id: true },
    });
    if (duplicate) return { status: "error", message: "Ce code promo existe déjà." };

    const coupon = await stripe.coupons.create({
      amount_off: amountOff,
      currency: "eur",
      duration: "forever",
      name: `100T - ${code}`,
      metadata: { promoCode: code },
    });

    try {
      await prisma.promoCode.upsert({
        where: { id: existing?.id ?? "new-promo-code" },
        update: {
          code,
          amountOff,
          eligiblePlans: JSON.stringify(parsed.data.eligiblePlans),
          validUntil,
          stripeCouponId: coupon.id,
          isActive: true,
        },
        create: {
          code,
          amountOff,
          eligiblePlans: JSON.stringify(parsed.data.eligiblePlans),
          validUntil,
          stripeCouponId: coupon.id,
        },
      });
    } catch (error) {
      await stripe.coupons.del(coupon.id).catch(() => undefined);
      throw error;
    }

    if (existing?.stripeCouponId) {
      await stripe.coupons.del(existing.stripeCouponId).catch(() => undefined);
    }
    revalidatePath("/admin");
    return { status: "success", message: "Code promo enregistré." };
  } catch (error) {
    return { status: "error", message: messageFromError(error) };
  }
}

export async function adminDeletePromoCodeAction(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    await requireAdminUser();
    const promoCodeId = formData.get("promoCodeId");
    if (!promoCodeId || typeof promoCodeId !== "string") {
      return { status: "error", message: "Code promo introuvable." };
    }

    const promoCode = await prisma.promoCode.delete({ where: { id: promoCodeId } });
    await stripe.coupons.del(promoCode.stripeCouponId).catch(() => undefined);
    revalidatePath("/admin");
    return { status: "success", message: "Code promo supprimé." };
  } catch (error) {
    return { status: "error", message: messageFromError(error) };
  }
}

async function cancelStripeSubscriptions(subscriptions: Array<{ stripeSubscriptionId: string | null }>) {
  for (const subscription of subscriptions) {
    if (!subscription.stripeSubscriptionId) continue;

    try {
      await stripe.subscriptions.cancel(subscription.stripeSubscriptionId);
    } catch {
      // Ignore Stripe cancellation failures here so local cleanup can still complete.
    }
  }
}

function revalidateDeletedUserPaths(coachSlug?: string | null) {
  revalidatePath("/admin");
  revalidatePath("/coachs");
  revalidatePath("/tableau-de-bord");

  if (coachSlug) {
    revalidatePath(`/coach/${coachSlug}`);
  }
}

const PROGRAM_PDF_DIRECTORY = path.join(process.cwd(), "public", "uploads", "programs");
const PROGRAM_PDF_PUBLIC_PREFIX = "/uploads/programs";
const MAX_PROGRAM_PDF_BYTES = 10 * 1024 * 1024;
// Dossier dédié, distinct de celui des PDF de programmes coach ("uploads/pdfs") : les deux dossiers
// partageaient le même chemin auparavant, ce qui faisait que le scan automatique des ebooks nutrition
// (ensureNutritionEbooksSeeded) transformait chaque PDF de programme coach en faux ebook nutrition.
const NUTRITION_EBOOK_DIRECTORY = path.join(process.cwd(), "public", "uploads", "nutrition-ebooks");
const NUTRITION_EBOOK_PUBLIC_PREFIX = "/uploads/nutrition-ebooks";
const MAX_NUTRITION_EBOOK_BYTES = 25 * 1024 * 1024;
const CONTACT_MESSAGES_DIRECTORY = path.join(process.cwd(), "storage");
const CONTACT_MESSAGES_FILE = path.join(CONTACT_MESSAGES_DIRECTORY, "contact-messages.jsonl");
const RESEND_API_KEY = process.env.RESEND_API_KEY;
const CONTACT_TO_EMAIL = process.env.CONTACT_TO_EMAIL;
const CONTACT_FROM_EMAIL = process.env.CONTACT_FROM_EMAIL;
const WELCOME_FROM_EMAIL = process.env.WELCOME_FROM_EMAIL;
const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";

let resendClient: Resend | null = null;

function getPublicAssetAbsolutePath(publicPath: string) {
  return path.join(process.cwd(), "public", ...publicPath.replace(/^\/+/, "").split("/"));
}

async function persistContactMessage(message: Record<string, string>) {
  await mkdir(CONTACT_MESSAGES_DIRECTORY, { recursive: true });
  await appendFile(CONTACT_MESSAGES_FILE, `${JSON.stringify(message)}\n`, "utf8");
}

function getResendClient() {
  if (!RESEND_API_KEY) {
    throw new Error("RESEND_API_KEY est manquante. Configure Resend pour activer le formulaire de contact.");
  }

  if (!resendClient) {
    resendClient = new Resend(RESEND_API_KEY);
  }

  return resendClient;
}

async function sendContactMessageEmail(message: {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  subject: string;
  message: string;
}) {
  if (!CONTACT_FROM_EMAIL || !CONTACT_TO_EMAIL) {
    throw new Error("CONTACT_FROM_EMAIL ou CONTACT_TO_EMAIL manque dans le .env. Configure les emails Resend pour activer le formulaire de contact.");
  }

  const fullName = `${message.firstName} ${message.lastName}`.trim();
  const safePhone = message.phone.trim() || "Non renseigné";

  await getResendClient().emails.send({
    from: CONTACT_FROM_EMAIL,
    to: [CONTACT_TO_EMAIL],
    subject: `[100T Contact] ${message.subject}`,
    replyTo: message.email,
    text: [
      `Nouveau message de contact 100T`,
      "",
      `Nom: ${fullName}`,
      `Email: ${message.email}`,
      `Téléphone: ${safePhone}`,
      `Sujet: ${message.subject}`,
      "",
      "Message:",
      message.message,
    ].join("\n"),
    html: `
      <div style="font-family:Arial,sans-serif;line-height:1.6;color:#101010">
        <h1 style="margin:0 0 16px;font-size:20px;">Nouveau message de contact 100T</h1>
        <p style="margin:0 0 8px;"><strong>Nom :</strong> ${fullName}</p>
        <p style="margin:0 0 8px;"><strong>Email :</strong> ${message.email}</p>
        <p style="margin:0 0 8px;"><strong>Téléphone :</strong> ${safePhone}</p>
        <p style="margin:0 0 8px;"><strong>Sujet :</strong> ${message.subject}</p>
        <div style="margin-top:16px;padding:16px;border-radius:12px;background:#f5f5ef;border:1px solid #e5e7eb;white-space:pre-wrap;">${message.message}</div>
      </div>
    `,
  });
}

async function sendWelcomeEmail(message: {
  firstName: string;
  email: string;
  role: RoleValue;
}) {
  const fromEmail = WELCOME_FROM_EMAIL || CONTACT_FROM_EMAIL;

  if (!fromEmail) {
    throw new Error("WELCOME_FROM_EMAIL ou CONTACT_FROM_EMAIL manque dans le .env. Configure une adresse expéditrice pour les emails de bienvenue.");
  }

  const destinationPath = message.role === Role.COACH ? "/coach-studio" : "/tableau-de-bord";
  const destinationLabel = message.role === Role.COACH ? "Accéder à mon studio coach" : "Accéder à mon espace";
  const roleLine =
    message.role === Role.COACH
      ? "Ton dossier coach a bien été créé. Tu peux maintenant finaliser ton espace et préparer tes contenus avant validation."
      : "Ton compte 100T est prêt. Tu peux maintenant explorer les coachs, comparer les offres et débloquer ton accompagnement.";

  await getResendClient().emails.send({
    from: fromEmail,
    to: [message.email],
    subject: "Bienvenue sur 100T",
    html: `
      <div style="margin:0;padding:32px 16px;background:#050505;font-family:Arial,sans-serif;color:#f8fafc;">
        <div style="max-width:640px;margin:0 auto;border:1px solid rgba(255,255,255,0.08);border-radius:28px;overflow:hidden;background:linear-gradient(180deg,rgba(17,17,17,0.98),rgba(10,10,10,0.98));box-shadow:0 24px 60px rgba(0,0,0,0.28);">
          <div style="padding:32px;background:radial-gradient(circle at top left, rgba(207,253,90,0.18), transparent 0 32%), linear-gradient(180deg, rgba(255,255,255,0.04), rgba(255,255,255,0.01));border-bottom:1px solid rgba(255,255,255,0.06);">
            <div style="display:inline-block;padding:8px 14px;border-radius:999px;background:rgba(207,253,90,0.14);color:#cffd5a;font-size:11px;font-weight:800;letter-spacing:0.18em;text-transform:uppercase;">Bienvenue sur 100T</div>
            <h1 style="margin:18px 0 0;font-size:34px;line-height:1.05;font-weight:900;text-transform:uppercase;letter-spacing:-0.04em;color:#ffffff;">Ton compte est activé.</h1>
            <p style="margin:14px 0 0;font-size:15px;line-height:1.7;color:rgba(248,250,252,0.76);">Bonjour ${message.firstName}, ${roleLine}</p>
          </div>
          <div style="padding:28px 32px 32px;">
            <div style="display:grid;gap:12px;">
              <div style="border:1px solid rgba(255,255,255,0.06);border-radius:20px;background:rgba(255,255,255,0.025);padding:18px;">
                <p style="margin:0;font-size:11px;font-weight:800;letter-spacing:0.16em;text-transform:uppercase;color:#cffd5a;">Prochaine étape</p>
                <p style="margin:10px 0 0;font-size:15px;line-height:1.7;color:rgba(248,250,252,0.82);">Connecte-toi à ton espace pour poursuivre ton parcours sur 100T.</p>
              </div>
            </div>
            <div style="margin-top:24px;">
              <a href="${APP_URL}${destinationPath}" style="display:inline-block;padding:14px 22px;border-radius:999px;background:#cffd5a;color:#050505;text-decoration:none;font-size:12px;font-weight:900;letter-spacing:0.16em;text-transform:uppercase;">${destinationLabel}</a>
            </div>
            <p style="margin:20px 0 0;font-size:13px;line-height:1.7;color:rgba(248,250,252,0.56);">Si tu n'es pas à l'origine de cette inscription, ignore simplement cet email.</p>
          </div>
        </div>
      </div>
    `,
    text: [
      "Bienvenue sur 100T",
      "",
      `Bonjour ${message.firstName},`,
      roleLine,
      "",
      `${destinationLabel} : ${APP_URL}${destinationPath}`,
    ].join("\n"),
  });
}

async function persistProgramPdf(file: File) {
  if (!file.size) {
    throw new Error("Ajoute un PDF à importer.");
  }

  const fileName = file.name.toLowerCase();
  const isPdf = file.type === "application/pdf" || fileName.endsWith(".pdf");

  if (!isPdf) {
    throw new Error("Le fichier doit être un PDF.");
  }

  if (file.size > MAX_PROGRAM_PDF_BYTES) {
    throw new Error("Le PDF dépasse la limite de 10 Mo.");
  }

  await mkdir(PROGRAM_PDF_DIRECTORY, { recursive: true });

  const storedFileName = `${Date.now()}-${randomUUID()}.pdf`;
  const absolutePath = path.join(PROGRAM_PDF_DIRECTORY, storedFileName);
  const buffer = Buffer.from(await file.arrayBuffer());

  await writeFile(absolutePath, buffer);

  return `${PROGRAM_PDF_PUBLIC_PREFIX}/${storedFileName}`;
}

async function persistNutritionEbookPdf(file: File) {
  if (!file.size) {
    throw new Error("Ajoute un ebook PDF.");
  }

  const fileName = file.name.toLowerCase();
  const isPdf = file.type === "application/pdf" || fileName.endsWith(".pdf");

  if (!isPdf) {
    throw new Error("Le fichier ebook doit être un PDF.");
  }

  if (file.size > MAX_NUTRITION_EBOOK_BYTES) {
    throw new Error("L'ebook dépasse la limite de 25 Mo.");
  }

  await mkdir(NUTRITION_EBOOK_DIRECTORY, { recursive: true });

  const storedFileName = `${Date.now()}-${randomUUID()}.pdf`;
  const absolutePath = path.join(NUTRITION_EBOOK_DIRECTORY, storedFileName);
  const buffer = Buffer.from(await file.arrayBuffer());

  await writeFile(absolutePath, buffer);

  return {
    fileName: storedFileName,
    fileUrl: `${NUTRITION_EBOOK_PUBLIC_PREFIX}/${storedFileName}`,
  };
}

async function deleteNutritionEbookFileIfPresent(fileUrl?: string | null) {
  if (!fileUrl || !fileUrl.startsWith(NUTRITION_EBOOK_PUBLIC_PREFIX)) {
    return;
  }

  try {
    await unlink(getPublicAssetAbsolutePath(fileUrl));
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") {
      throw error;
    }
  }
}

async function deleteNutritionEbookCoverIfPresent(imageUrl?: string | null) {
  if (!imageUrl || !imageUrl.startsWith("/uploads/ebook-covers/")) return;
  try {
    await unlink(getPublicAssetAbsolutePath(imageUrl));
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") throw error;
  }
}

async function deleteProgramPdfIfPresent(pdfUrl?: string | null) {
  if (!pdfUrl || !pdfUrl.startsWith(PROGRAM_PDF_PUBLIC_PREFIX)) {
    return;
  }

  try {
    await unlink(getPublicAssetAbsolutePath(pdfUrl));
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") {
      throw error;
    }
  }
}

async function requireAdminUser() {
  const user = await getCurrentUser();

  if (!user) {
    redirect("/connexion");
  }

  if (user.role !== Role.ADMIN) {
    redirect("/");
  }

  return user;
}

async function requireApprovedCoachUser() {
  const user = await getCurrentUser();

  if (!user || user.role !== Role.COACH || !user.coachProfile) {
    redirect("/connexion");
  }

  if (user.coachProfile.approvalStatus !== CoachApplicationStatus.APPROVED) {
    redirect("/coach-studio");
  }

  return user;
}

export async function registerAction(_: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = registerSchema.safeParse({
    firstName: formData.get("firstName"),
    lastName: formData.get("lastName"),
    email: formData.get("email"),
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
    role: formData.get("role"),
    headline: formData.get("headline") || undefined,
    bio: formData.get("bio") || undefined,
    photoUrl: formData.get("photoUrl") || undefined,
    monthlyPrice: formData.get("monthlyPrice") || undefined,
    discipline: formData.get("discipline") || undefined,
    specialities: formData.get("specialities") || undefined,
    diplomas: formData.get("diplomas") || undefined,
    diplomaFileUrl: formData.get("diplomaFileUrl") || undefined,
    skills: formData.get("skills") || undefined,
    experienceYears: formData.get("experienceYears") || undefined,
    coachedClientsCount: formData.get("coachedClientsCount") || undefined,
    addressLine1: formData.get("addressLine1") || undefined,
    city: formData.get("city") || undefined,
    postalCode: formData.get("postalCode") || undefined,
    country: formData.get("country") || undefined,
    phone: formData.get("phone") || undefined,
    instagramUrl: formData.get("instagramUrl") || undefined,
    tiktokUrl: formData.get("tiktokUrl") || undefined,
    youtubeUrl: formData.get("youtubeUrl") || undefined,
    linkedinUrl: formData.get("linkedinUrl") || undefined,
    websiteUrl: formData.get("websiteUrl") || undefined,
  });

  if (!parsed.success) {
    return {
      status: "error",
      message: parsed.error.issues[0]?.message,
    };
  }

  const {
    firstName,
    lastName,
    email,
    password,
    role,
    headline,
    bio,
    photoUrl,
    discipline,
    specialities,
    diplomas,
    diplomaFileUrl,
    skills,
    experienceYears,
    coachedClientsCount,
    addressLine1,
    city,
    postalCode,
    country,
    phone,
    instagramUrl,
    tiktokUrl,
    youtubeUrl,
    linkedinUrl,
    websiteUrl,
  } = parsed.data;

  const existingUser = await prisma.user.findUnique({
    where: { email },
    select: { id: true },
  });

  if (existingUser) {
    return {
      status: "error",
      message: "Un compte existe déjà avec cette adresse email.",
    };
  }

  const user = await prisma.user.create({
    data: {
      firstName,
      lastName,
      email,
      role,
      passwordHash: await hashPassword(password),
      ...(role === Role.COACH
        ? {
            coachProfile: {
              create: {
                slug: await createUniqueSlug(`${firstName}-${lastName}`),
                approvalStatus: CoachApplicationStatus.PENDING,
                headline: headline!,
                bio: bio!,
                photoUrl: normalizeOptionalString(photoUrl),
                monthlyPrice: PLATFORM_MONTHLY_PRICE,
                discipline: discipline!,
                specialities: specialities!,
                diplomas: diplomas ?? null,
                diplomaFileUrl: diplomaFileUrl ?? null,
                skills: skills ?? "",
                experienceYears: experienceYears!,
                coachedClientsCount: coachedClientsCount!,
                addressLine1: addressLine1 ?? "",
                city: city ?? "",
                postalCode: postalCode ?? "",
                country: country ?? "France",
                phone: normalizeOptionalString(phone),
                instagramUrl: normalizeOptionalString(instagramUrl),
                tiktokUrl: normalizeOptionalString(tiktokUrl),
                youtubeUrl: normalizeOptionalString(youtubeUrl),
                linkedinUrl: normalizeOptionalString(linkedinUrl),
                websiteUrl: normalizeOptionalString(websiteUrl),
              },
            },
          }
        : {}),
    },
  });

  try {
    await sendWelcomeEmail({
      firstName,
      email,
      role,
    });
  } catch (error) {
    console.error("Welcome email failed", error);
  }

  await createUserSession(user.id);

  if (role === Role.COACH) {
    redirect("/coach-studio");
  }

  const redirectAfter = formData.get("redirectAfter");
  if (typeof redirectAfter === "string" && redirectAfter.startsWith("/") && !redirectAfter.startsWith("//")) {
    redirect(redirectAfter);
  }

  redirect("/tableau-de-bord");
}

export async function loginAction(_: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    return {
      status: "error",
      message: parsed.error.issues[0]?.message,
    };
  }

  const user = await prisma.user.findUnique({
    where: { email: parsed.data.email },
    include: {
      coachProfile: true,
    },
  });

  if (!user) {
    return {
      status: "error",
      message: "Aucun compte ne correspond à ces identifiants.",
    };
  }

  const passwordIsValid = await verifyPassword(parsed.data.password, user.passwordHash);

  if (!passwordIsValid) {
    return {
      status: "error",
      message: "Aucun compte ne correspond à ces identifiants.",
    };
  }

  await createUserSession(user.id);

  if (user.role === Role.ADMIN) {
    redirect("/admin");
  }

  if (user.role === Role.COACH) {
    redirect("/coach-studio");
  }

  const redirectAfter = formData.get("redirectAfter");
  if (typeof redirectAfter === "string" && redirectAfter.startsWith("/") && !redirectAfter.startsWith("//")) {
    redirect(redirectAfter);
  }

  redirect("/tableau-de-bord");
}

export async function logoutAction() {
  await destroySession();
  redirect("/");
}

export async function requestPasswordResetAction(_: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = forgotPasswordSchema.safeParse({
    email: formData.get("email"),
  });

  if (!parsed.success) {
    return {
      status: "error",
      message: parsed.error.issues[0]?.message,
    };
  }

  const user = await prisma.user.findUnique({
    where: { email: parsed.data.email },
    select: { id: true },
  });

  if (user) {
    await createPasswordResetToken(user.id);
  }

  return {
    status: "success",
    message:
      "Si cette adresse existe, un email de réinitialisation a été simulé. En local, consulte la base pour récupérer le lien.",
  };
}

export async function submitContactMessageAction(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const parsed = contactMessageSchema.safeParse({
      firstName: formData.get("firstName"),
      lastName: formData.get("lastName"),
      email: formData.get("email"),
      phone: formData.get("phone") || "",
      subject: formData.get("subject"),
      message: formData.get("message"),
    });

    if (!parsed.success) {
      return {
        status: "error",
        message: parsed.error.issues[0]?.message,
      };
    }

    const contactMessage = {
      firstName: parsed.data.firstName,
      lastName: parsed.data.lastName,
      email: parsed.data.email,
      phone: parsed.data.phone || "",
      subject: parsed.data.subject,
      message: parsed.data.message,
    };

    await persistContactMessage({
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      ...contactMessage,
    });

    await sendContactMessageEmail(contactMessage);

    return {
      status: "success",
      message: "Message envoyé. L'équipe 100T l'a bien reçu.",
    };
  } catch (error) {
    return {
      status: "error",
      message: messageFromError(error),
    };
  }
}

export async function resetPasswordAction(
  token: string,
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = resetPasswordSchema.safeParse({
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
  });

  if (!parsed.success) {
    return {
      status: "error",
      message: parsed.error.issues[0]?.message,
    };
  }

  const resetToken = await prisma.passwordResetToken.findUnique({
    where: { token },
  });

  if (!resetToken || resetToken.usedAt || resetToken.expiresAt <= new Date()) {
    return {
      status: "error",
      message: "Ce lien de réinitialisation n'est plus valide.",
    };
  }

  await prisma.$transaction([
    prisma.user.update({
      where: { id: resetToken.userId },
      data: { passwordHash: await hashPassword(parsed.data.password) },
    }),
    prisma.passwordResetToken.update({
      where: { id: resetToken.id },
      data: { usedAt: new Date() },
    }),
  ]);

  return {
    status: "success",
    message: "Mot de passe mis à jour. Tu peux maintenant te connecter.",
  };
}

export async function subscribeToCoachAction(coachId: string): Promise<ActionState> {
  const user = await getCurrentUser();

  if (!user) {
    redirect("/connexion");
  }

  if (user.role !== Role.USER) {
    return {
      status: "error",
      message: "Un compte coach ne peut pas souscrire à un abonnement utilisateur.",
    };
  }

  const coach = await prisma.coachProfile.findUnique({
    where: { id: coachId },
    select: { slug: true, approvalStatus: true },
  });

  if (!coach) {
    return {
      status: "error",
      message: "Coach introuvable.",
    };
  }

  if (coach.approvalStatus !== CoachApplicationStatus.APPROVED) {
    return {
      status: "error",
      message: "Ce profil coach n'est pas encore disponible à l'abonnement.",
    };
  }

  // Enforce one subscription per user
  const existingSub = await prisma.subscription.findUnique({
    where: { subscriberId: user.id },
  });

  if (existingSub && existingSub.currentPeriodEnd > new Date() && !existingSub.cancelAtPeriodEnd) {
    if (!existingSub.coachId) {
      // Platform plan already paid for, coach not picked yet — assign now, no extra charge.
      await prisma.subscription.update({
        where: { subscriberId: user.id },
        data: { coachId, pendingCoachId: null },
      });

      revalidatePath(`/coach/${coach.slug}`);
      revalidatePath("/tableau-de-bord");

      return {
        status: "success",
        message: "Coach sélectionné ! Les programmes sont débloqués immédiatement.",
      };
    }

    return {
      status: "error",
      message: "Tu es déjà abonné à un coach. Résilie d'abord ton abonnement ou utilise \"Changer de coach\".",
    };
  }

  const currentPeriodEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

  await prisma.subscription.upsert({
    where: { subscriberId: user.id },
    update: {
      coachId,
      currentPeriodEnd,
      cancelAtPeriodEnd: false,
      pendingCoachId: null,
    },
    create: {
      subscriberId: user.id,
      coachId,
      currentPeriodEnd,
    },
  });

  revalidatePath(`/coach/${coach.slug}`);
  revalidatePath("/tableau-de-bord");

  return {
    status: "success",
    message: "Abonnement confirmé. Les programmes sont débloqués immédiatement.",
  };
}

export async function switchCoachAction(newCoachId: string): Promise<ActionState> {
  const user = await getCurrentUser();

  if (!user) {
    redirect("/connexion");
  }

  if (user.role !== Role.USER) {
    return { status: "error", message: "Action non autorisée." };
  }

  const newCoach = await prisma.coachProfile.findUnique({
    where: { id: newCoachId },
    select: { slug: true, approvalStatus: true, user: { select: { firstName: true, lastName: true } } },
  });

  if (!newCoach || newCoach.approvalStatus !== CoachApplicationStatus.APPROVED) {
    return { status: "error", message: "Coach introuvable ou indisponible." };
  }

  const newCoachName = [newCoach.user.firstName, newCoach.user.lastName].filter(Boolean).join(" ") || "ce coach";

  const subscription = await prisma.subscription.findUnique({
    where: { subscriberId: user.id },
    include: { coach: true },
  });

  if (!subscription || subscription.currentPeriodEnd <= new Date() || subscription.cancelAtPeriodEnd) {
    return { status: "error", message: "Aucun abonnement actif à reporter. Souscris directement." };
  }

  if (subscription.coachId === newCoachId) {
    return { status: "error", message: "Tu es déjà abonné à ce coach." };
  }

  await prisma.subscription.update({
    where: { subscriberId: user.id },
    data: { pendingCoachId: newCoachId },
  });

  revalidatePath(`/coach/${newCoach.slug}`);
  if (subscription.coach?.slug) revalidatePath(`/coach/${subscription.coach.slug}`);
  revalidatePath("/tableau-de-bord");

  return {
    status: "success",
    message: `Changement de coach programmé. Tu rejoindras ${newCoachName} à la prochaine période.`,
  };
}

export async function cancelPendingCoachSwitchAction(): Promise<void> {
  const user = await getCurrentUser();

  if (!user) {
    redirect("/connexion");
  }

  await prisma.subscription.updateMany({
    where: { subscriberId: user.id },
    data: { pendingCoachId: null },
  });

  revalidatePath("/tableau-de-bord");
}

export async function cancelSubscriptionAction(subscriptionId: string) {
  const user = await getCurrentUser();

  if (!user) {
    redirect("/connexion");
  }

  const subscription = await prisma.subscription.findUnique({
    where: { id: subscriptionId },
    include: { coach: true },
  });

  if (!subscription || subscription.subscriberId !== user.id) {
    throw new Error("Abonnement introuvable.");
  }

  // Block cancellation during commitment period
  if (subscription.commitmentEndDate && subscription.commitmentEndDate > new Date()) {
    const end = subscription.commitmentEndDate.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
    throw new Error(`Ton engagement court jusqu'au ${end}. La résiliation sera possible à partir de cette date.`);
  }

  // Cancel in Stripe at period end if a Stripe subscription exists
  if (subscription.stripeSubscriptionId) {
    await stripe.subscriptions.update(subscription.stripeSubscriptionId, {
      cancel_at_period_end: true,
    });
  }

  await prisma.subscription.update({
    where: { id: subscriptionId },
    data: {
      cancelAtPeriodEnd: true,
    },
  });

  revalidatePath("/tableau-de-bord");
  if (subscription.coach?.slug) revalidatePath(`/coach/${subscription.coach.slug}`);
}

export async function deleteOwnAccountAction(_: ActionState, formData: FormData): Promise<ActionState> {
  const user = await getCurrentUser();

  if (!user) {
    redirect("/connexion");
  }

  if (user.role !== Role.USER) {
    return {
      status: "error",
      message: "La suppression autonome est disponible uniquement pour les comptes abonnés.",
    };
  }

  const confirmation = String(formData.get("confirmDeletion") || "").trim().toUpperCase();

  if (confirmation !== "SUPPRIMER") {
    return {
      status: "error",
      message: 'Tape "SUPPRIMER" pour confirmer la suppression de ton compte.',
    };
  }

  const targetUser = await prisma.user.findUnique({
    where: { id: user.id },
    include: {
      coachProfile: true,
      subscriptions: {
        select: {
          stripeSubscriptionId: true,
        },
      },
    },
  });

  if (!targetUser) {
    await destroySession();
    redirect("/");
  }

  await cancelStripeSubscriptions(targetUser.subscriptions);
  await prisma.user.delete({ where: { id: targetUser.id } });
  await destroySession();

  revalidateDeletedUserPaths(targetUser.coachProfile?.slug);
  redirect("/");
}

export async function claimNutritionEbookAction(
  ebookId: string,
  _: ActionState,
  _formData: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();

  if (!user) {
    redirect("/connexion");
  }

  if (user.role !== Role.USER) {
    return {
      status: "error",
      message: "Seuls les abonnés peuvent télécharger un ebook nutritionnel.",
    };
  }

  const subscription = await prisma.subscription.findUnique({
    where: { subscriberId: user.id },
    select: { currentPeriodEnd: true },
  });

  if (!subscription || subscription.currentPeriodEnd <= new Date()) {
    return {
      status: "error",
      message: "Un abonnement actif ONE ou PLUS est nécessaire pour accéder aux ebooks nutritionnels.",
    };
  }

  const ebooks = await getNutritionEbooks();
  const selected = ebooks.find((ebook: (typeof ebooks)[number]) => ebook.id === ebookId);

  if (!selected) {
    return {
      status: "error",
      message: "Ebook introuvable.",
    };
  }

  const currentUser = await prisma.user.findUnique({
    where: { id: user.id },
    select: {
      nutritionEbookId: true,
    },
  });

  if (currentUser?.nutritionEbookId && currentUser.nutritionEbookId !== ebookId) {
    return {
      status: "error",
      message: "Tu as déjà choisi un ebook nutritionnel. Ce choix ne peut plus être modifié.",
    };
  }

  if (!currentUser?.nutritionEbookId) {
    await prisma.user.update({
      where: { id: user.id },
      data: {
        nutritionEbookId: ebookId,
        nutritionEbookChosenAt: new Date(),
      },
    });
  }

  revalidatePath("/ebooks-nutrition");
  revalidatePath("/tableau-de-bord");
  redirect(selected.href);
}

export async function adminSaveNutritionEbookAction(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    await requireAdminUser();

    const ebookId = String(formData.get("ebookId") || "").trim();
    const title = String(formData.get("title") || "").trim();
    const description = String(formData.get("description") || "").trim();
    const eyebrow = normalizeOptionalString(String(formData.get("eyebrow") || ""));
    const sortOrder = Number(formData.get("sortOrder"));
    const currentFileName = normalizeOptionalString(String(formData.get("currentFileName") || ""));
    const currentFileUrl = normalizeOptionalString(String(formData.get("currentFileUrl") || ""));
    const currentCoverImageUrl = normalizeOptionalString(String(formData.get("currentCoverImageUrl") || ""));
    const ebookFile = formData.get("ebookFile");
    const coverImageFile = formData.get("coverImageFile");

    if (title.length < 3) {
      return { status: "error", message: "Le titre de l'ebook est requis." };
    }

    if (description.length < 10) {
      return { status: "error", message: "Ajoute une description plus précise pour l'ebook." };
    }

    if (!Number.isInteger(sortOrder) || sortOrder < 0) {
      return { status: "error", message: "L'ordre d'affichage est invalide." };
    }

    let nextFileName = currentFileName;
    let nextFileUrl = currentFileUrl;
    let nextCoverImageUrl = currentCoverImageUrl;

    if (ebookFile instanceof File && ebookFile.size > 0) {
      const uploaded = await persistNutritionEbookPdf(ebookFile);
      nextFileName = uploaded.fileName;
      nextFileUrl = uploaded.fileUrl;
    }

    if (coverImageFile instanceof File && coverImageFile.size > 0) {
      const allowedTypes = ["image/jpeg", "image/png", "image/webp"];
      if (!allowedTypes.includes(coverImageFile.type)) {
        return { status: "error", message: "La couverture doit être au format JPG, PNG ou WebP." };
      }
      if (coverImageFile.size > 8 * 1024 * 1024) {
        return { status: "error", message: "La couverture dépasse la limite de 8 Mo." };
      }
      const extension = coverImageFile.type === "image/png" ? "png" : coverImageFile.type === "image/webp" ? "webp" : "jpg";
      const storedName = `${Date.now()}-${randomUUID()}.${extension}`;
      const coverPath = path.join(process.cwd(), "public", "uploads", "ebook-covers", storedName);
      await mkdir(path.dirname(coverPath), { recursive: true });
      await writeFile(coverPath, Buffer.from(await coverImageFile.arrayBuffer()));
      nextCoverImageUrl = `/uploads/ebook-covers/${storedName}`;
    }

    if (!nextFileName || !nextFileUrl) {
      return { status: "error", message: "Ajoute un PDF pour cet ebook." };
    }

    if (ebookId) {
      const existing = await prisma.nutritionEbook.findUnique({
        where: { id: ebookId },
        select: { fileUrl: true },
      });

      if (!existing) {
        return { status: "error", message: "Ebook introuvable." };
      }

      await prisma.nutritionEbook.update({
        where: { id: ebookId },
        data: {
          title,
          description,
          eyebrow,
          sortOrder,
          fileName: nextFileName,
          fileUrl: nextFileUrl,
          coverImageUrl: nextCoverImageUrl || null,
          isActive: true,
        },
      });

      if (currentFileUrl && nextFileUrl !== currentFileUrl) {
        await deleteNutritionEbookFileIfPresent(currentFileUrl);
      }
      if (currentCoverImageUrl && nextCoverImageUrl !== currentCoverImageUrl) {
        await deleteNutritionEbookCoverIfPresent(currentCoverImageUrl);
      }
    } else {
      await prisma.nutritionEbook.create({
        data: {
          title,
          description,
          eyebrow,
          sortOrder,
          fileName: nextFileName,
          fileUrl: nextFileUrl,
          coverImageUrl: nextCoverImageUrl || null,
          isActive: true,
        },
      });
    }

    revalidatePath("/admin");
    revalidatePath("/ebooks-nutrition");
    revalidatePath("/tableau-de-bord");

    return {
      status: "success",
      message: ebookId ? "Ebook nutritionnel mis à jour." : "Ebook nutritionnel ajouté.",
    };
  } catch (error) {
    return { status: "error", message: messageFromError(error) };
  }
}

export async function adminDeleteNutritionEbookAction(ebookId: string, formData: FormData): Promise<void> {
  await requireAdminUser();
  ensureAdminDeletionConfirmed(formData);

  const ebook = await prisma.nutritionEbook.findUnique({
    where: { id: ebookId },
    select: {
      id: true,
      fileUrl: true,
      coverImageUrl: true,
    },
  });

  if (!ebook) {
    throw new Error("Ebook introuvable.");
  }

  await prisma.$transaction([
    prisma.user.updateMany({
      where: { nutritionEbookId: ebook.id },
      data: {
        nutritionEbookId: null,
        nutritionEbookChosenAt: null,
      },
    }),
    prisma.nutritionEbook.delete({ where: { id: ebook.id } }),
  ]);

  await deleteNutritionEbookFileIfPresent(ebook.fileUrl);
  await deleteNutritionEbookCoverIfPresent(ebook.coverImageUrl);

  revalidatePath("/admin");
  revalidatePath("/ebooks-nutrition");
  revalidatePath("/tableau-de-bord");
}

export async function saveCoachProfileAction(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const user = await requireApprovedCoachUser();

    const parsed = coachProfileSchema.safeParse({
      slug: formData.get("slug"),
      headline: formData.get("headline"),
      bio: formData.get("bio"),
      photoUrl: formData.get("photoUrl"),
      coverImageUrl: formData.get("coverImageUrl"),
      discipline: formData.get("discipline"),
      specialities: formData.get("specialities"),
      skills: formData.get("skills"),
      experienceYears: formData.get("experienceYears"),
      coachedClientsCount: formData.get("coachedClientsCount"),
      addressLine1: formData.get("addressLine1"),
      city: formData.get("city"),
      postalCode: formData.get("postalCode"),
      country: formData.get("country"),
      phone: formData.get("phone"),
      instagramUrl: formData.get("instagramUrl"),
      tiktokUrl: formData.get("tiktokUrl"),
      youtubeUrl: formData.get("youtubeUrl"),
      linkedinUrl: formData.get("linkedinUrl"),
      websiteUrl: formData.get("websiteUrl"),
    });

    if (!parsed.success) {
      return {
        status: "error",
        message: parsed.error.issues[0]?.message,
      };
    }

    const currentProfile = await prisma.coachProfile.findUnique({
      where: { userId: user.id },
      select: { id: true },
    });

    const slug = await createUniqueSlug(parsed.data.slug, currentProfile?.id);

    await prisma.coachProfile.upsert({
      where: { userId: user.id },
      update: {
        ...parsed.data,
        slug,
        photoUrl: normalizeOptionalString(parsed.data.photoUrl),
        coverImageUrl: normalizeOptionalString(parsed.data.coverImageUrl),
        phone: normalizeOptionalString(parsed.data.phone),
        instagramUrl: normalizeOptionalString(parsed.data.instagramUrl),
        tiktokUrl: normalizeOptionalString(parsed.data.tiktokUrl),
        youtubeUrl: normalizeOptionalString(parsed.data.youtubeUrl),
        linkedinUrl: normalizeOptionalString(parsed.data.linkedinUrl),
        websiteUrl: normalizeOptionalString(parsed.data.websiteUrl),
      },
      create: {
        userId: user.id,
        ...parsed.data,
        slug,
        monthlyPrice: PLATFORM_MONTHLY_PRICE,
        approvalStatus: CoachApplicationStatus.APPROVED,
        photoUrl: normalizeOptionalString(parsed.data.photoUrl),
        coverImageUrl: normalizeOptionalString(parsed.data.coverImageUrl),
        phone: normalizeOptionalString(parsed.data.phone),
        instagramUrl: normalizeOptionalString(parsed.data.instagramUrl),
        tiktokUrl: normalizeOptionalString(parsed.data.tiktokUrl),
        youtubeUrl: normalizeOptionalString(parsed.data.youtubeUrl),
        linkedinUrl: normalizeOptionalString(parsed.data.linkedinUrl),
        websiteUrl: normalizeOptionalString(parsed.data.websiteUrl),
      },
    });

    revalidatePath("/coach-studio");
    revalidatePath(`/coach/${slug}`);

    return {
      status: "success",
      message: "Profil coach mis à jour.",
    };
  } catch (error) {
    return {
      status: "error",
      message: messageFromError(error),
    };
  }
}

export async function saveProgramAction(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const user = await requireApprovedCoachUser();
    const coachProfile = user.coachProfile!;

    const parsed = programSchema.safeParse({
      programId: formData.get("programId") || undefined,
      title: formData.get("title"),
      description: formData.get("description"),
      coverImage: formData.get("coverImage"),
      difficulty: formData.get("difficulty") || Difficulty.DEBUTANT,
      totalDurationMinutes: formData.get("totalDurationMinutes"),
    });

    if (!parsed.success) {
      return {
        status: "error",
        message: parsed.error.issues[0]?.message,
      };
    }

    const data = {
      title: parsed.data.title,
      description: parsed.data.description,
      coverImage: parsed.data.coverImage || null,
      difficulty: parsed.data.difficulty,
      totalDurationMinutes: parsed.data.totalDurationMinutes,
      coachId: coachProfile.id,
      isPublished: true,
    };

    if (parsed.data.programId) {
      const existing = await prisma.program.findUnique({
        where: { id: parsed.data.programId },
        select: { coachId: true },
      });

      if (!existing || existing.coachId !== coachProfile.id) {
        throw new Error("Programme introuvable.");
      }

      await prisma.program.update({
        where: { id: parsed.data.programId },
        data,
      });
    } else {
      await prisma.program.create({
        data,
      });
    }

    revalidatePath("/coach-studio");
    revalidatePath(`/coach/${coachProfile.slug}`);

    return {
      status: "success",
      message: "Programme enregistré.",
    };
  } catch (error) {
    return {
      status: "error",
      message: messageFromError(error),
    };
  }
}

export async function deleteProgramAction(programId: string) {
  const user = await requireApprovedCoachUser();
  const coachProfile = user.coachProfile!;

  const existing = await prisma.program.findUnique({
    where: { id: programId },
    select: { coachId: true, pdfUrl: true },
  });

  if (!existing || existing.coachId !== coachProfile.id) {
    throw new Error("Programme introuvable.");
  }

  await prisma.program.delete({
    where: { id: programId },
  });

  await deleteProgramPdfIfPresent(existing.pdfUrl);

  revalidatePath("/coach-studio");
  revalidatePath(`/coach/${coachProfile.slug}`);
}

export async function saveWorkoutSessionAction(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const user = await requireApprovedCoachUser();
    const coachProfile = user.coachProfile!;

    const blocks = JSON.parse(String(formData.get("exerciseBlocks") || "[]")) as unknown[];
    const parsed = workoutSessionSchema.safeParse({
      sessionId: formData.get("sessionId") || undefined,
      programId: formData.get("programId"),
      title: formData.get("title"),
      description: formData.get("description"),
      durationMinutes: formData.get("durationMinutes"),
      difficulty: formData.get("difficulty") || Difficulty.DEBUTANT,
      videoUrl: formData.get("videoUrl"),
      exerciseBlocks: blocks,
    });

    if (!parsed.success) {
      return {
        status: "error",
        message: parsed.error.issues[0]?.message,
      };
    }

    const program = await prisma.program.findUnique({
      where: { id: parsed.data.programId },
      include: {
        coach: true,
        workoutSessions: {
          orderBy: { order: "desc" },
          take: 1,
        },
      },
    });

    if (!program || program.coachId !== coachProfile.id) {
      throw new Error("Programme introuvable.");
    }

    const blocksData = parsed.data.exerciseBlocks.map((block, index) => ({
      name: block.name,
      sets: block.sets,
      reps: block.reps,
      restSeconds: block.restSeconds,
      notes: block.notes || null,
      videoUrl: block.videoUrl || null,
      order: index + 1,
    }));

    if (parsed.data.sessionId) {
      const session = await prisma.workoutSession.findUnique({
        where: { id: parsed.data.sessionId },
        select: { id: true, programId: true },
      });

      if (!session || session.programId !== program.id) {
        throw new Error("Séance introuvable.");
      }

      await prisma.$transaction([
        prisma.exerciseBlock.deleteMany({
          where: { sessionId: session.id },
        }),
        prisma.workoutSession.update({
          where: { id: session.id },
          data: {
            title: parsed.data.title,
            description: parsed.data.description,
            durationMinutes: parsed.data.durationMinutes,
            difficulty: parsed.data.difficulty,
            videoUrl: parsed.data.videoUrl || null,
            exerciseBlocks: {
              create: blocksData,
            },
          },
        }),
      ]);
    } else {
      const nextOrder = (program.workoutSessions[0]?.order || 0) + 1;

      await prisma.workoutSession.create({
        data: {
          programId: program.id,
          title: parsed.data.title,
          description: parsed.data.description,
          durationMinutes: parsed.data.durationMinutes,
          difficulty: parsed.data.difficulty,
          videoUrl: parsed.data.videoUrl || null,
          order: nextOrder,
          exerciseBlocks: {
            create: blocksData,
          },
        },
      });
    }

    revalidatePath("/coach-studio");
    revalidatePath(`/coach/${program.coach.slug}`);

    return {
      status: "success",
      message: "Séance enregistrée.",
    };
  } catch (error) {
    return {
      status: "error",
      message: messageFromError(error),
    };
  }
}

export async function deleteWorkoutSessionAction(sessionId: string) {
  const user = await requireApprovedCoachUser();
  const coachProfile = user.coachProfile!;

  const session = await prisma.workoutSession.findUnique({
    where: { id: sessionId },
    include: {
      program: {
        include: {
          coach: true,
        },
      },
    },
  });

  if (!session || session.program.coachId !== coachProfile.id) {
    throw new Error("Séance introuvable.");
  }

  await prisma.workoutSession.delete({
    where: { id: sessionId },
  });

  const remainingSessions = await prisma.workoutSession.findMany({
    where: { programId: session.programId },
    orderBy: { order: "asc" },
    select: { id: true },
  });

  await prisma.$transaction(
    remainingSessions.map((item: { id: string }, index: number) =>
      prisma.workoutSession.update({
        where: { id: item.id },
        data: { order: index + 1 },
      }),
    ),
  );

  revalidatePath("/coach-studio");
  revalidatePath(`/coach/${session.program.coach.slug}`);
}

export async function reorderWorkoutSessionsAction(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const user = await requireApprovedCoachUser();
    const coachProfile = user.coachProfile!;

    const programId = String(formData.get("programId") || "");
    const orderedSessionIds = String(formData.get("orderedSessionIds") || "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);

    const program = await prisma.program.findUnique({
      where: { id: programId },
      include: {
        coach: true,
        workoutSessions: {
          select: { id: true },
        },
      },
    });

    if (!program || program.coachId !== coachProfile.id) {
      throw new Error("Programme introuvable.");
    }

    if (orderedSessionIds.length !== program.workoutSessions.length) {
      throw new Error("Ordre de séances invalide.");
    }

    await prisma.$transaction(
      orderedSessionIds.map((sessionId, index) =>
        prisma.workoutSession.update({
          where: { id: sessionId },
          data: { order: index + 1 },
        }),
      ),
    );

    revalidatePath("/coach-studio");
    revalidatePath(`/coach/${program.coach.slug}`);

    return {
      status: "success",
      message: "Ordre des séances mis à jour.",
    };
  } catch (error) {
    return {
      status: "error",
      message: messageFromError(error),
    };
  }
}

export async function adminUpdateUserRoleAction(userId: string, formData: FormData): Promise<void> {
  const admin = await requireAdminUser();
  const parsed = adminUserRoleSchema.safeParse({
    role: formData.get("role"),
  });

  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message || "Rôle invalide.");
  }

  const targetUser = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      coachProfile: true,
    },
  });

  if (!targetUser) {
    throw new Error("Utilisateur introuvable.");
  }

  if (targetUser.id === admin.id && parsed.data.role !== Role.ADMIN) {
    const adminCount = await prisma.user.count({ where: { role: Role.ADMIN } });

    if (adminCount <= 1) {
      throw new Error("Impossible de retirer le dernier accès administrateur.");
    }
  }

  if (targetUser.role === Role.COACH && parsed.data.role !== Role.COACH && targetUser.coachProfile) {
    throw new Error(
      "Convertir un coach vers un autre rôle supprimerait sa logique métier. Gère ce compte manuellement après migration de son contenu.",
    );
  }

  const updateData =
    parsed.data.role === Role.COACH && !targetUser.coachProfile
      ? {
          role: parsed.data.role,
          coachProfile: {
            create: {
              slug: await createUniqueSlug(`${targetUser.firstName || "coach"}-${targetUser.lastName || targetUser.id}`),
              approvalStatus: CoachApplicationStatus.APPROVED,
              headline: "Coach sportif professionnel sur 100T.",
              bio: "Profil créé par un administrateur. Personnalise ensuite la bio, les spécialités et l'offre.",
              monthlyPrice: 29,
              discipline: "Musculation",
              specialities: "Transformation physique",
              skills: "Programmation, progression",
              experienceYears: 1,
              coachedClientsCount: 0,
              addressLine1: "Adresse à compléter",
              city: "Ville à compléter",
              postalCode: "00000",
              country: "France",
            },
          },
        }
      : {
          role: parsed.data.role,
        };

  await prisma.user.update({
    where: { id: userId },
    data: updateData,
  });

  revalidatePath("/admin");
}

function ensureAdminDeletionConfirmed(formData: FormData) {
  const confirmed = formData.get("confirmDeletion");

  if (confirmed !== "yes") {
    throw new Error("Confirmation de suppression manquante.");
  }
}

export async function adminDeleteUserAction(userId: string, formData: FormData): Promise<void> {
  const admin = await requireAdminUser();
  ensureAdminDeletionConfirmed(formData);

  if (admin.id === userId) {
    throw new Error("Tu ne peux pas supprimer ton propre compte administrateur.");
  }

  const targetUser = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      coachProfile: true,
      subscriptions: {
        select: {
          stripeSubscriptionId: true,
        },
      },
    },
  });

  if (!targetUser) {
    throw new Error("Utilisateur introuvable.");
  }

  if (targetUser.role === Role.ADMIN) {
    const adminCount = await prisma.user.count({ where: { role: Role.ADMIN } });
    if (adminCount <= 1) {
      throw new Error("Impossible de supprimer le dernier administrateur.");
    }
  }

  await cancelStripeSubscriptions(targetUser.subscriptions);

  await prisma.user.delete({ where: { id: userId } });

  revalidateDeletedUserPaths(targetUser.coachProfile?.slug);
}

export async function adminDeleteCoachAction(coachId: string, formData: FormData): Promise<void> {
  await requireAdminUser();
  ensureAdminDeletionConfirmed(formData);

  const coach = await prisma.coachProfile.findUnique({
    where: { id: coachId },
    select: {
      id: true,
      slug: true,
      userId: true,
    },
  });

  if (!coach) {
    throw new Error("Coach introuvable.");
  }

  await prisma.$transaction([
    prisma.coachProfile.delete({ where: { id: coachId } }),
    prisma.user.update({ where: { id: coach.userId }, data: { role: Role.USER } }),
  ]);

  revalidatePath("/admin");
  revalidatePath("/coachs");
  revalidatePath("/coach-studio");
  revalidatePath(`/coach/${coach.slug}`);
}

export async function adminReviewCoachApplicationAction(coachId: string, formData: FormData): Promise<ActionState> {
  try {
    await requireAdminUser();

    const parsed = adminCoachApplicationReviewSchema.safeParse({
      status: formData.get("status"),
      reviewNotes: formData.get("reviewNotes"),
    });

    if (!parsed.success) {
      return { status: "error", message: parsed.error.issues[0]?.message || "Décision invalide." };
    }

    const coach = await prisma.coachProfile.findUnique({
      where: { id: coachId },
      select: { id: true, slug: true, userId: true },
    });

    if (!coach) {
      return { status: "error", message: "Candidature introuvable." };
    }

    await prisma.coachProfile.update({
      where: { id: coachId },
      data: {
        approvalStatus: parsed.data.status,
        reviewedAt: new Date(),
        reviewNotes: normalizeOptionalString(parsed.data.reviewNotes),
      },
    });

    revalidatePath("/admin");
    revalidatePath("/coach-studio");
    revalidatePath(`/coach/${coach.slug}`);
    revalidatePath("/coachs");
    return {
      status: "success",
      message: parsed.data.status === "APPROVED" ? "Candidature validée." : "Candidature refusée.",
    };
  } catch (error) {
    return { status: "error", message: messageFromError(error) };
  }
}

export async function adminToggleProgramPublishAction(programId: string): Promise<ActionState> {
  try {
    await requireAdminUser();

    const program = await prisma.program.findUnique({
      where: { id: programId },
      include: {
        coach: true,
      },
    });

    if (!program) {
      return { status: "error", message: "Programme introuvable. La liste a peut-être changé, recharge la page." };
    }

    await prisma.program.update({
      where: { id: programId },
      data: {
        isPublished: !program.isPublished,
      },
    });

    revalidatePath("/admin");
    revalidatePath(`/coach/${program.coach.slug}`);
    revalidatePath(`/programmes/${program.id}`);
    return {
      status: "success",
      message: program.isPublished ? "Programme masqué." : "Programme publié.",
    };
  } catch (error) {
    return { status: "error", message: messageFromError(error) };
  }
}

export async function adminDeleteProgramAction(programId: string, formData: FormData): Promise<void> {
  await requireAdminUser();
  ensureAdminDeletionConfirmed(formData);

  const program = await prisma.program.findUnique({
    where: { id: programId },
    include: {
      coach: {
        select: {
          slug: true,
        },
      },
    },
  });

  if (!program) {
    throw new Error("Programme introuvable.");
  }

  await deleteProgramPdfIfPresent(program.pdfUrl);
  await prisma.program.delete({ where: { id: programId } });

  revalidatePath("/admin");
  revalidatePath(`/coach/${program.coach.slug}`);
  revalidatePath(`/programmes/${programId}`);
}

export async function adminCreatePdfProgramAction(_: ActionState, formData: FormData): Promise<ActionState> {
  let pdfUrl: string | null = null;

  try {
    await requireAdminUser();

    const parsed = adminPdfProgramSchema.safeParse({
      coachId: formData.get("coachId"),
      title: formData.get("title"),
      description: formData.get("description"),
      coverImage: formData.get("coverImage"),
      difficulty: formData.get("difficulty") || Difficulty.DEBUTANT,
      totalDurationMinutes: formData.get("totalDurationMinutes"),
    });

    if (!parsed.success) {
      return {
        status: "error",
        message: parsed.error.issues[0]?.message,
      };
    }

    const file = formData.get("pdfFile");

    if (!(file instanceof File)) {
      return {
        status: "error",
        message: "Ajoute un PDF à importer.",
      };
    }

    const coach = await prisma.coachProfile.findUnique({
      where: { id: parsed.data.coachId },
      select: { id: true, slug: true },
    });

    if (!coach) {
      return {
        status: "error",
        message: "Coach introuvable.",
      };
    }

    pdfUrl = await persistProgramPdf(file);

    const program = await prisma.program.create({
      data: {
        coachId: coach.id,
        title: parsed.data.title,
        description: parsed.data.description,
        coverImage: parsed.data.coverImage || null,
        pdfUrl,
        difficulty: parsed.data.difficulty,
        totalDurationMinutes: parsed.data.totalDurationMinutes,
        isPublished: true,
      },
    });

    revalidatePath("/admin");
    revalidatePath(`/coach/${coach.slug}`);
    revalidatePath(`/programmes/${program.id}`);

    return {
      status: "success",
      message: "Programme PDF importé et attribué au coach.",
    };
  } catch (error) {
    if (pdfUrl) {
      await deleteProgramPdfIfPresent(pdfUrl);
    }

    return {
      status: "error",
      message: messageFromError(error),
    };
  }
}

export async function adminDeleteSubscriptionAction(subscriptionId: string): Promise<void> {
  await requireAdminUser();

  const subscription = await prisma.subscription.findUnique({
    where: { id: subscriptionId },
    include: {
      coach: true,
    },
  });

  if (!subscription) {
    throw new Error("Abonnement introuvable.");
  }

  await prisma.subscription.delete({
    where: { id: subscriptionId },
  });

  revalidatePath("/admin");
  if (subscription.coach?.slug) revalidatePath(`/coach/${subscription.coach.slug}`);
  revalidatePath("/tableau-de-bord");
}

export async function adminCreateCategoryAction(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    await requireAdminUser();

    const name = formData.get("name");
    if (!name || typeof name !== "string" || !name.trim()) {
      return { status: "error", message: "Le nom de la catégorie est requis." };
    }

    const trimmedName = name.trim();
    const slug = slugify(trimmedName) || `categorie-${Date.now()}`;

    await prisma.category.create({
      data: { name: trimmedName, slug },
    });

    revalidatePath("/admin");
    revalidatePath("/coachs");
    return { status: "success", message: `Catégorie « ${trimmedName} » créée.` };
  } catch (error) {
    return { status: "error", message: messageFromError(error) };
  }
}

export async function adminDeleteCategoryAction(categoryId: string): Promise<void> {
  await requireAdminUser();

  await prisma.category.delete({ where: { id: categoryId } });

  revalidatePath("/admin");
  revalidatePath("/coachs");
}

export async function adminAssignCoachCategoryAction(coachId: string, formData: FormData): Promise<void> {
  await requireAdminUser();

  const categoryId = formData.get("categoryId");

  await prisma.coachProfile.update({
    where: { id: coachId },
    data: { categoryId: categoryId && typeof categoryId === "string" && categoryId !== "" ? categoryId : null },
  });

  revalidatePath("/admin");
  revalidatePath("/coachs");
}

export async function selectMonthlyProgramAction(
  programId: string,
  month: number,
  year: number,
): Promise<ActionState> {
  try {
    const user = await getCurrentUser();

    if (!user) {
      redirect("/connexion");
    }

    if (user.role !== Role.USER) {
      return { status: "error", message: "Seuls les abonnés peuvent sélectionner un programme du mois." };
    }

    const program = await prisma.program.findUnique({
      where: { id: programId },
      select: { coachId: true, isPublished: true },
    });

    if (!program || !program.isPublished) {
      return { status: "error", message: "Programme introuvable." };
    }

    const subscription = await prisma.subscription.findUnique({
      where: { subscriberId: user.id },
      select: { currentPeriodEnd: true, plan: true },
    });

    if (!subscription || subscription.currentPeriodEnd <= new Date()) {
      return { status: "error", message: "Aucun abonnement actif. Abonne-toi à une offre sur /offres." };
    }

    // Check monthly limit based on plan
    const plan = subscription.plan ?? "ESSENTIELLE";
    const limit = PLAN_MONTHLY_LIMIT[plan] ?? 1;

    const submission = pickPublishedSubmission(
      await prisma.programSubmission.findMany({
        where: { linkedProgramId: programId },
        select: { durationMonths: true, status: true, reviewedAt: true, createdAt: true },
      }),
    );

    if (plan === "ESSENTIELLE_ANNUELLE" && (submission?.durationMonths ?? 1) > 1) {
      return {
        status: "error",
        message: "Ce programme dure plusieurs mois. L'offre PLUS est nécessaire pour le sélectionner afin de pouvoir résilier à la fin du programme.",
      };
    }

    // Check if this program is already selected this month (idempotent)
    const alreadySelected = await prisma.monthlyProgramSelection.findUnique({
      where: { userId_programId_month_year: { userId: user.id, programId, month, year } },
    });

    if (!alreadySelected) {
      // Count how many different programs selected this month
      const currentSelections = await prisma.monthlyProgramSelection.count({
        where: { userId: user.id, month, year },
      });

      if (currentSelections >= limit) {
        return {
          status: "error",
          message: `Tu as atteint la limite de ${limit} programme${limit > 1 ? "s" : ""} par mois pour ton offre.`,
        };
      }
    }

    await prisma.monthlyProgramSelection.upsert({
      where: { userId_programId_month_year: { userId: user.id, programId, month, year } },
      update: {},
      create: { userId: user.id, programId, month, year },
    });

    revalidatePath("/tableau-de-bord");
    revalidatePath(`/programmes/${programId}`);
    revalidatePath(`/coach`);

    return { status: "success", message: "Programme sélectionné pour ce mois." };
  } catch (error) {
    return { status: "error", message: messageFromError(error) };
  }
}

const COVER_IMAGE_DIRECTORY = path.join(process.cwd(), "public", "uploads", "covers");
const COVER_IMAGE_PUBLIC_PREFIX = "/uploads/covers";
const MAX_COVER_IMAGE_BYTES = 10 * 1024 * 1024;

const PDF_DIRECTORY = path.join(process.cwd(), "public", "uploads", "pdfs");
const PDF_PUBLIC_PREFIX = "/uploads/pdfs";
const MAX_PDF_BYTES = 190 * 1024 * 1024;

async function persistPdf(file: File): Promise<string> {
  if (file.type !== "application/pdf") {
    throw new Error("Le fichier doit être au format PDF.");
  }
  if (file.size > MAX_PDF_BYTES) {
    throw new Error("Le fichier PDF dépasse la limite de 190 Mo.");
  }
  await mkdir(PDF_DIRECTORY, { recursive: true });
  const storedFileName = `${Date.now()}-${randomUUID()}.pdf`;
  const absolutePath = path.join(PDF_DIRECTORY, storedFileName);
  const buffer = Buffer.from(await file.arrayBuffer());
  await writeFile(absolutePath, buffer);
  return `${PDF_PUBLIC_PREFIX}/${storedFileName}`;
}

async function persistCoverImage(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) {
    throw new Error("L'image de couverture doit être un fichier image.");
  }
  if (file.size > MAX_COVER_IMAGE_BYTES) {
    throw new Error("L'image de couverture dépasse la limite de 5 Mo.");
  }
  // Convertit n'importe quel format d'image source en WebP pour accepter tous les formats.
  let buffer: Buffer;
  try {
    buffer = await sharp(Buffer.from(await file.arrayBuffer())).rotate().webp({ quality: 85 }).toBuffer();
  } catch {
    throw new Error("Format d'image non reconnu pour la couverture.");
  }
  await mkdir(COVER_IMAGE_DIRECTORY, { recursive: true });
  const storedFileName = `${Date.now()}-${randomUUID()}.webp`;
  const absolutePath = path.join(COVER_IMAGE_DIRECTORY, storedFileName);
  await writeFile(absolutePath, buffer);
  return `${COVER_IMAGE_PUBLIC_PREFIX}/${storedFileName}`;
}

// Copie le fichier physique sous un nouveau nom : évite que deux enregistrements (ex. un dépôt cloné
// et l'original) partagent le même fichier sur disque, ce qui casserait l'un des deux à la suppression de l'autre.
async function duplicatePublicFile(publicUrl: string, directory: string, publicPrefix: string): Promise<string> {
  const sourcePath = getPublicAssetAbsolutePath(publicUrl);
  const ext = path.extname(sourcePath) || ".pdf";
  const storedFileName = `${Date.now()}-${randomUUID()}${ext}`;
  const destinationPath = path.join(directory, storedFileName);
  await mkdir(directory, { recursive: true });
  await copyFile(sourcePath, destinationPath);
  return `${publicPrefix}/${storedFileName}`;
}

export async function submitProgramAction(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const user = await requireApprovedCoachUser();

    const rawEquipment = formData.getAll("equipment") as string[];

    const parsed = programSubmissionSchema.safeParse({
      submissionId: formData.get("submissionId") || undefined,
      title: formData.get("title"),
      description: formData.get("description"),
      coverImageUrl: formData.get("coverImageUrl") || "",
      level: formData.get("level"),
      durationMonths: formData.get("durationMonths"),
      sessionsPerWeek: formData.get("sessionsPerWeek"),
      avgSessionMinutes: formData.get("avgSessionMinutes"),
      equipment: rawEquipment,
      equipmentFreeText: formData.get("equipmentFreeText") || undefined,
    });

    if (!parsed.success) {
      return { status: "error", message: parsed.error.issues[0]?.message };
    }

    const { submissionId, coverImageUrl, equipment, ...fields } = parsed.data;

    // Handle cover image file upload if provided
    let finalCoverImageUrl: string | undefined = coverImageUrl || undefined;
    const coverFile = formData.get("coverImageFile");
    if (coverFile instanceof File && coverFile.size > 0) {
      finalCoverImageUrl = await persistCoverImage(coverFile);
    }

    // Handle PDF upload if provided (becomes month 1 PDF)
    let firstPdfUrl: string | null = null;
    const pdfFile = formData.get("pdfFile");
    if (pdfFile instanceof File && pdfFile.size > 0) {
      firstPdfUrl = await persistPdf(pdfFile);
    }

    const coachProfile = user.coachProfile!;

    const data = {
      title: fields.title,
      description: fields.description,
      coverImageUrl: finalCoverImageUrl ?? null,
      level: fields.level,
      durationMonths: fields.durationMonths,
      sessionsPerWeek: fields.sessionsPerWeek,
      avgSessionMinutes: fields.avgSessionMinutes,
      equipment: JSON.stringify(equipment),
      equipmentFreeText: fields.equipmentFreeText ?? null,
    };

    if (submissionId) {
      const existing = await prisma.programSubmission.findFirst({
        where: { id: submissionId, coachId: coachProfile.id },
        include: {
          pdfs: {
            orderBy: { monthNumber: "asc" },
          },
        },
      });

      if (!existing) {
        return { status: "error", message: "Dépôt introuvable." };
      }

      if (existing.status === "PENDING") {
        await prisma.programSubmission.update({
          where: { id: submissionId },
          data,
        });

        if (firstPdfUrl) {
          await prisma.submissionPdf.upsert({
            where: { submissionId_monthNumber: { submissionId, monthNumber: 1 } },
            update: { pdfUrl: firstPdfUrl },
            create: { submissionId, monthNumber: 1, pdfUrl: firstPdfUrl },
          });
        }
      } else if (existing.status === "REJECTED") {
        await prisma.programSubmission.update({
          where: { id: submissionId },
          data: {
            ...data,
            status: "PENDING",
            adminNotes: null,
            reviewedAt: null,
          },
        });

        if (firstPdfUrl) {
          await prisma.submissionPdf.upsert({
            where: { submissionId_monthNumber: { submissionId, monthNumber: 1 } },
            update: { pdfUrl: firstPdfUrl },
            create: { submissionId, monthNumber: 1, pdfUrl: firstPdfUrl },
          });
        }
      } else {
        // Duplique les fichiers physiques : sinon ce nouveau dépôt partage le même PDF/couverture
        // que l'ancien, et la suppression de l'ancien dépôt casse les fichiers de la copie.
        const clonedCoverImageUrl =
          finalCoverImageUrl && finalCoverImageUrl === existing.coverImageUrl
            ? await duplicatePublicFile(finalCoverImageUrl, COVER_IMAGE_DIRECTORY, COVER_IMAGE_PUBLIC_PREFIX)
            : finalCoverImageUrl ?? null;

        const clonedSubmission = await prisma.programSubmission.create({
          data: {
            ...data,
            coverImageUrl: clonedCoverImageUrl,
            coachId: coachProfile.id,
            status: "PENDING",
            adminNotes: null,
            reviewedAt: null,
            linkedProgramId: existing.linkedProgramId,
          },
        });

        const pdfsToClone = await Promise.all(
          existing.pdfs.map(async (pdf) => {
            if (pdf.monthNumber === 1 && firstPdfUrl) {
              return { monthNumber: pdf.monthNumber, label: pdf.label, pdfUrl: firstPdfUrl };
            }
            const duplicatedPdfUrl = await duplicatePublicFile(pdf.pdfUrl, PDF_DIRECTORY, PDF_PUBLIC_PREFIX);
            return { monthNumber: pdf.monthNumber, label: pdf.label, pdfUrl: duplicatedPdfUrl };
          }),
        );

        if (!pdfsToClone.some((pdf) => pdf.monthNumber === 1)) {
          if (!firstPdfUrl) {
            return { status: "error", message: "Le PDF du mois 1 est obligatoire pour soumettre une modification." };
          }
          pdfsToClone.push({ monthNumber: 1, label: null, pdfUrl: firstPdfUrl });
        }

        await prisma.submissionPdf.createMany({
          data: pdfsToClone.map((pdf) => ({
            submissionId: clonedSubmission.id,
            monthNumber: pdf.monthNumber,
            label: pdf.label ?? null,
            pdfUrl: pdf.pdfUrl,
          })),
        });
      }
    } else {
      // First PDF is required for new submissions
      if (!firstPdfUrl) {
        return { status: "error", message: "Le PDF du mois 1 est obligatoire pour créer un dépôt." };
      }
      const newSub = await prisma.programSubmission.create({
        data: { ...data, coachId: coachProfile.id },
      });
      await prisma.submissionPdf.create({
        data: { submissionId: newSub.id, monthNumber: 1, pdfUrl: firstPdfUrl },
      });
    }

    revalidatePath("/coach-studio");
    return { status: "success", message: "Dépôt de programme envoyé à l'administration." };
  } catch (error) {
    return { status: "error", message: messageFromError(error) };
  }
}

export async function addSubmissionPdfAction(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const user = await requireApprovedCoachUser();
    const coachProfile = user.coachProfile!;

    const submissionId = formData.get("submissionId");
    if (!submissionId || typeof submissionId !== "string") {
      return { status: "error", message: "Identifiant du dépôt manquant." };
    }

    const monthNumber = Number(formData.get("monthNumber"));
    if (!Number.isInteger(monthNumber) || monthNumber < 1) {
      return { status: "error", message: "Numéro de mois invalide." };
    }

    const label = (formData.get("label") as string | null)?.trim() || null;

    // Verify ownership
    const submission = await prisma.programSubmission.findFirst({
      where: { id: submissionId, coachId: coachProfile.id },
      select: { id: true, durationMonths: true },
    });
    if (!submission) {
      return { status: "error", message: "Dépôt introuvable." };
    }
    if (monthNumber > submission.durationMonths) {
      return { status: "error", message: `Ce programme ne dure que ${submission.durationMonths} mois.` };
    }

    const pdfFile = formData.get("pdfFile");
    if (!(pdfFile instanceof File) || pdfFile.size === 0) {
      return { status: "error", message: "Sélectionne un fichier PDF." };
    }

    const pdfUrl = await persistPdf(pdfFile);
    const previousPdf = await prisma.submissionPdf.findUnique({
      where: { submissionId_monthNumber: { submissionId, monthNumber } },
      select: { pdfUrl: true },
    });

    await prisma.submissionPdf.upsert({
      where: { submissionId_monthNumber: { submissionId, monthNumber } },
      update: { pdfUrl, label },
      create: { submissionId, monthNumber, pdfUrl, label: label ?? null },
    });

    if (previousPdf && previousPdf.pdfUrl !== pdfUrl) {
      try {
        await unlink(getPublicAssetAbsolutePath(previousPdf.pdfUrl));
      } catch { /* ignore if file already gone */ }
    }

    revalidatePath("/coach-studio");
    return { status: "success", message: `PDF du mois ${monthNumber} enregistré.` };
  } catch (error) {
    return { status: "error", message: messageFromError(error) };
  }
}

export async function removeSubmissionPdfAction(pdfId: string): Promise<void> {
  const user = await requireApprovedCoachUser();
  const coachProfile = user.coachProfile!;

  const pdf = await prisma.submissionPdf.findFirst({
    where: {
      id: pdfId,
      submission: { coachId: coachProfile.id },
    },
    select: { id: true, pdfUrl: true, submission: { select: { id: true, status: true } } },
  });
  if (!pdf) return;

  await prisma.submissionPdf.delete({ where: { id: pdfId } });

  if (pdf.submission.status === "APPROVED") {
    await prisma.programSubmission.update({
      where: { id: pdf.submission.id },
      data: { status: "PENDING", adminNotes: null, reviewedAt: null },
    });
  }

  // Remove physical file
  try {
    const absPath = getPublicAssetAbsolutePath(pdf.pdfUrl);
    await unlink(absPath);
  } catch { /* ignore if file already gone */ }

  revalidatePath("/coach-studio");
}

export async function removeProgramSubmissionAction(submissionId: string): Promise<void> {
  const user = await requireApprovedCoachUser();
  const coachProfile = user.coachProfile!;

  const submission = await prisma.programSubmission.findFirst({
    where: { id: submissionId, coachId: coachProfile.id },
    include: { pdfs: true },
  });
  if (!submission) {
    throw new Error("Dépôt introuvable.");
  }

  await prisma.programSubmission.delete({ where: { id: submissionId } });

  for (const pdf of submission.pdfs) {
    try {
      await unlink(getPublicAssetAbsolutePath(pdf.pdfUrl));
    } catch { /* ignore if file already gone */ }
  }

  if (submission.coverImageUrl) {
    try {
      await unlink(getPublicAssetAbsolutePath(submission.coverImageUrl));
    } catch { /* ignore if file already gone */ }
  }

  if (submission.linkedProgramId) {
    const program = await prisma.program.findFirst({
      where: { id: submission.linkedProgramId, coachId: coachProfile.id },
      select: { id: true, pdfUrl: true },
    });
    if (program) {
      await prisma.program.delete({ where: { id: program.id } });
      await deleteProgramPdfIfPresent(program.pdfUrl);
    }
  }

  revalidatePath("/coach-studio");
  revalidatePath(`/coach/${coachProfile.slug}`);
}

export async function adminReviewProgramSubmissionAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    await requireAdminUser();

    const submissionId = formData.get("submissionId");
    if (!submissionId || typeof submissionId !== "string") {
      return { status: "error", message: "Identifiant du dépôt manquant." };
    }

    const parsed = adminProgramSubmissionReviewSchema.safeParse({
      status: formData.get("status"),
      adminNotes: formData.get("adminNotes") || undefined,
    });

    if (!parsed.success) {
      return { status: "error", message: parsed.error.issues[0]?.message };
    }

    const submission = await prisma.programSubmission.findUnique({
      where: { id: submissionId },
      include: { coach: { select: { id: true, slug: true } } },
    });

    if (!submission) {
      return { status: "error", message: "Dépôt introuvable." };
    }

    let linkedProgramId: string | null = submission.linkedProgramId;

    if (parsed.data.status === "APPROVED" && !linkedProgramId) {
      const equipment: string[] = JSON.parse(submission.equipment) as string[];
      const equipmentLabel = [
        ...equipment,
        ...(submission.equipmentFreeText ? [submission.equipmentFreeText] : []),
      ].join(", ");

      // Map ProgramLevel to Difficulty (best effort)
      const levelToDifficulty: Record<string, string> = {
        ACCESSIBLE_TOUS: "DEBUTANT",
        DEBUTANT: "DEBUTANT",
        INTERMEDIAIRE: "INTERMEDIAIRE",
        AVANCE: "AVANCE",
        EXPERT: "EXPERT",
      };
      const difficulty = levelToDifficulty[submission.level] ?? "DEBUTANT";

      const program = await prisma.program.create({
        data: {
          coachId: submission.coach.id,
          title: submission.title,
          description: `${submission.description}\n\n[Niveau : ${submission.level.replace("_", " ")}] [Durée : ${submission.durationMonths} mois] [${submission.sessionsPerWeek} séances/sem.] [${submission.avgSessionMinutes} min/séance] [Matériel : ${equipmentLabel}]`,
          coverImage: submission.coverImageUrl,
          difficulty: difficulty as "DEBUTANT" | "INTERMEDIAIRE" | "AVANCE" | "EXPERT",
          totalDurationMinutes: submission.durationMonths * 4 * (parseInt(submission.sessionsPerWeek, 10) || 3) * submission.avgSessionMinutes,
          isPublished: true,
        },
      });
      linkedProgramId = program.id;
    } else if (parsed.data.status === "APPROVED" && linkedProgramId) {
      const equipment: string[] = JSON.parse(submission.equipment) as string[];
      const equipmentLabel = [
        ...equipment,
        ...(submission.equipmentFreeText ? [submission.equipmentFreeText] : []),
      ].join(", ");

      const levelToDifficulty: Record<string, string> = {
        ACCESSIBLE_TOUS: "DEBUTANT",
        DEBUTANT: "DEBUTANT",
        INTERMEDIAIRE: "INTERMEDIAIRE",
        AVANCE: "AVANCE",
        EXPERT: "EXPERT",
      };
      const difficulty = levelToDifficulty[submission.level] ?? "DEBUTANT";

      await prisma.program.update({
        where: { id: linkedProgramId },
        data: {
          title: submission.title,
          description: `${submission.description}\n\n[Niveau : ${submission.level.replace("_", " ")}] [Durée : ${submission.durationMonths} mois] [${submission.sessionsPerWeek} séances/sem.] [${submission.avgSessionMinutes} min/séance] [Matériel : ${equipmentLabel}]`,
          coverImage: submission.coverImageUrl,
          difficulty: difficulty as "DEBUTANT" | "INTERMEDIAIRE" | "AVANCE" | "EXPERT",
          totalDurationMinutes: submission.durationMonths * 4 * (parseInt(submission.sessionsPerWeek, 10) || 3) * submission.avgSessionMinutes,
          isPublished: true,
        },
      });
    }

    await prisma.programSubmission.update({
      where: { id: submissionId },
      data: {
        status: parsed.data.status,
        adminNotes: parsed.data.adminNotes ?? null,
        reviewedAt: new Date(),
        linkedProgramId,
      },
    });

    revalidatePath("/admin");
    revalidatePath("/coach-studio");
    revalidatePath(`/coach/${submission.coach.slug}`);
    return {
      status: "success",
      message: parsed.data.status === "APPROVED" ? "Programme approuvé et publié." : "Dépôt refusé.",
    };
  } catch (error) {
    return { status: "error", message: messageFromError(error) };
  }
}

export async function adminReviewProgramSubmissionFormAction(formData: FormData): Promise<void> {
  await adminReviewProgramSubmissionAction({ status: "idle" }, formData);
}
