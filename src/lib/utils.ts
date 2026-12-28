import { Difficulty, type DifficultyValue, type ProgramLevelValue } from "@/lib/domain";

export const APP_NAME = "100T";

export const difficultyLabels: Record<DifficultyValue, string> = {
  DEBUTANT: "Débutant",
  INTERMEDIAIRE: "Intermédiaire",
  AVANCE: "Avancé",
  EXPERT: "Expert",
};

export const programLevelLabels: Record<ProgramLevelValue, string> = {
  ACCESSIBLE_TOUS: "Accessible à tous",
  DEBUTANT: "Débutant",
  INTERMEDIAIRE: "Intermédiaire",
  AVANCE: "Avancé",
  EXPERT: "Expert",
};

export function formatPrice(monthlyPrice: number) {
  return new Intl.NumberFormat("fr-FR", {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: 0,
  }).format(monthlyPrice);
}

export function formatDate(date: Date) {
  return new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "medium",
  }).format(date);
}

export function formatDuration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;

  if (hours === 0) {
    return `${minutes} min`;
  }

  if (remainder === 0) {
    return `${hours} h`;
  }

  return `${hours} h ${remainder} min`;
}

export function fullName(firstName?: string | null, lastName?: string | null) {
  return [firstName, lastName].filter(Boolean).join(" ") || "Coach 100T";
}

export function slugify(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 50);
}

export function splitCommaValues(value: string) {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

export function difficultyOptions() {
  return Object.entries(difficultyLabels).map(([value, label]) => ({
    value,
    label,
  }));
}

/**
 * Calcule combien de mois du programme sont débloqués pour un abonné,
 * en partant de la date de début de son abonnement.
 *
 * - Mois 1 : disponible dès le premier jour d'abonnement.
 * - Mois 2 : débloqué le jour du renouvellement mensuel (1 mois après startedAt).
 * - Mois N : débloqué N-1 mois après startedAt.
 *
 * Ex : abonné le 14 mai → mois 2 débloqué le 14 juin, mois 3 le 14 juillet, etc.
 */
export function getUnlockedMonths(startedAt: Date, now: Date = new Date()): number {
  // Mois 1 est toujours disponible ; le mois N+1 l'est dès que sa date de déblocage est passée.
  let unlocked = 1;
  while (unlocked < 600 && getMonthUnlockDate(startedAt, unlocked + 1) <= now) {
    unlocked += 1;
  }
  return unlocked;
}

/**
 * Retourne la date à laquelle le mois N d'un programme sera débloqué,
 * calculée à partir de la date de début d'abonnement.
 * Mois 1 → même jour que startedAt. Mois 2 → startedAt + 1 mois. Etc.
 * Un début le 31 tombe le dernier jour des mois plus courts (31 janv. → 28 ou 29 févr. → 31 mars).
 */
export function getMonthUnlockDate(startedAt: Date, monthNumber: number): Date {
  const targetMonthIndex = startedAt.getMonth() + (monthNumber - 1);
  const year = startedAt.getFullYear() + Math.floor(targetMonthIndex / 12);
  const month = ((targetMonthIndex % 12) + 12) % 12;
  const lastDayOfMonth = new Date(year, month + 1, 0).getDate();
  const d = new Date(startedAt);
  d.setFullYear(year, month, Math.min(startedAt.getDate(), lastDayOfMonth));
  return d;
}

/**
 * Mois et année de sélection en cours, à l'heure de Paris : le même mois partout
 * (serveur en UTC ou non), sans dépendre de l'horloge du navigateur.
 */
export function getSelectionPeriod(now: Date = new Date()): { month: number; year: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "numeric",
  }).formatToParts(now);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  const year = Number(parts.find((part) => part.type === "year")?.value);
  return { month, year };
}

type SubmissionVersion = {
  status: string;
  reviewedAt: Date | null;
  createdAt: Date;
};

/**
 * Plusieurs dépôts peuvent pointer vers le même programme : modifier un programme approuvé crée une copie.
 * La version montrée aux abonnés est la dernière approuvée ; à défaut, la dernière revue, puis la plus récente.
 */
export function pickPublishedSubmission<T extends SubmissionVersion>(submissions: T[]): T | null {
  const time = (date: Date | null) => (date ? date.getTime() : 0);
  const byLatest = (a: T, b: T) =>
    time(b.reviewedAt) - time(a.reviewedAt) || b.createdAt.getTime() - a.createdAt.getTime();
  const approved = submissions.filter((submission) => submission.status === "APPROVED").sort(byLatest);
  if (approved.length) return approved[0];
  return [...submissions].sort(byLatest)[0] ?? null;
}

// Dossiers privés : même liste que PRIVATE_UPLOAD_FOLDERS dans src/lib/storage.ts.
const PRIVATE_UPLOAD_URL = /^\/uploads\/(pdfs|programs|nutrition-ebooks|diplomas)\//;

/**
 * Lien à afficher pour un fichier déposé. Les URL privées enregistrées en base (/uploads/pdfs/…)
 * deviennent /fichiers/pdfs/…, servi par l'application avec contrôle d'accès ; les autres restent telles quelles.
 */
export function fileHref(url: string): string;
export function fileHref(url: string | null | undefined): string | null | undefined;
export function fileHref(url: string | null | undefined) {
  return url ? url.replace(PRIVATE_UPLOAD_URL, "/fichiers/$1/") : url;
}
