"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";

import { AdminUploadProgramForm } from "@/components/admin-upload-program-form";
import {
  adminAssignCoachCategoryAction,
  adminCreateCategoryAction,
  adminDeleteNutritionEbookAction,
  adminDeleteCoachAction,
  adminDeleteCategoryAction,
  adminDeleteProgramAction,
  adminDeletePromoCodeAction,
  adminDeleteSubscriptionAction,
  adminSaveNutritionEbookAction,
  adminSavePromoCodeAction,
  adminSyncStripePaymentsAction,
  adminDeleteUserAction,
  adminReviewCoachApplicationAction,
  adminReviewProgramSubmissionAction,
  adminToggleProgramPublishAction,
  adminUpdateUserRoleAction,
} from "@/lib/actions";
import { EQUIPMENT_OPTIONS, PLATFORM_MONTHLY_PRICE, Role } from "@/lib/domain";
import { fileHref, formatDate, formatPrice, programLevelLabels } from "@/lib/utils";

/* ─────────────────────────── types ─────────────────────────── */

type CoachSalesRow = {
  coachId: string | null;
  slug: string | null;
  displayName: string;
  currentMonth: number;
  previousMonth: number;
  total: number;
  paymentsCount: number;
  activeSubscribers: number;
};

type AdminData = {
  coachSales: {
    rows: CoachSalesRow[];
    totals: { currentMonth: number; previousMonth: number; total: number; paymentsCount: number };
    currentPeriod: { month: number; year: number };
    previousPeriod: { month: number; year: number };
    lastRecordedAt: Date | null;
  };
  metrics: {
    totalUsers: number;
    totalSubscribers: number;
    totalCoachAccounts: number;
    approvedCoaches: number;
    pendingCoachApplications: number;
    totalAdmins: number;
    totalPrograms: number;
    publishedPrograms: number;
    unpublishedPrograms: number;
    totalSubscriptions: number;
    totalSessions: number;
  };
  users: Array<{
    id: string;
    displayName: string;
    email: string;
    role: string;
    createdAt: Date;
    coachProfile: { id: string; slug: string; discipline: string; approvalStatus: string } | null;
    _count: { subscriptions: number };
  }>;
  coaches: Array<{
    id: string;
    displayName: string;
    slug: string;
    discipline: string;
    _count: { subscriptions: number; programs: number };
  }>;
  coachOptions: Array<{ id: string; slug: string; displayName: string; discipline: string; categoryId: string | null; categoryName: string | null; approvalStatus: "PENDING" | "APPROVED" | "REJECTED" }>;
  categories: Array<{ id: string; name: string; slug: string; createdAt: Date; coachCount: number }>;
  coachApplications: Array<{
    id: string;
    displayName: string;
    photoUrl: string | null;
    approvalStatus: string;
    discipline: string;
    headline: string;
    bio: string;
    experienceYears: number;
    coachedClientsCount: number;
    city: string;
    postalCode: string;
    country: string;
    addressLine1: string;
    specialities: string;
    skills: string;
    diplomas: string | null;
    diplomaFileUrl: string | null;
    phone: string | null;
    instagramUrl: string | null;
    tiktokUrl: string | null;
    youtubeUrl: string | null;
    linkedinUrl: string | null;
    websiteUrl: string | null;
    createdAt: Date;
    reviewNotes: string | null;
    user: { email: string };
  }>;
  programs: Array<{
    id: string;
    title: string;
    description: string;
    isPublished: boolean;
    pdfUrl: string | null;
    totalDurationMinutes: number;
    updatedAt: Date;
    coachName: string;
    _count: { workoutSessions: number };
  }>;
  subscriptions: Array<{
    id: string;
    subscriberName: string;
    coachName: string;
    cancelAtPeriodEnd: boolean;
    startedAt: Date;
    currentPeriodEnd: Date;
  }>;
  programSubmissions: Array<{
    id: string;
    title: string;
    description: string;
    coverImageUrl: string | null;
    level: string;
    durationMonths: number;
    sessionsPerWeek: string;
    avgSessionMinutes: number;
    equipment: string;
    equipmentFreeText: string | null;
    status: string;
    adminNotes: string | null;
    createdAt: Date;
    coachName: string;
    coachSlug: string;
    pdfs: Array<{ id: string; monthNumber: number; pdfUrl: string }>;
  }>;
  nutritionEbooks: Array<{
    id: string;
    title: string;
    description: string;
    eyebrow: string | null;
    sortOrder: number;
    fileName: string;
    fileUrl: string;
    coverImageUrl: string | null;
    isActive: boolean;
    updatedAt: Date;
    chosenCount: number;
  }>;
  promoCodes: Array<{
    id: string;
    code: string;
    amountOff: number;
    eligiblePlans: string[];
    validUntil: Date | null;
    isActive: boolean;
  }>;
};

/* ─────────────────────────── icons ─────────────────────────── */

function Icon({ path, className = "h-4 w-4" }: { path: string; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <path d={path} />
    </svg>
  );
}

const ICONS = {
  dashboard:     "M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z",
  applications:  "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM19 8l2 2 4-4",
  users:         "M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75",
  coaches:       "M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z",
  submissions:   "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M16 13H8M16 17H8M10 9H8",
  programs:      "M4 19.5A2.5 2.5 0 0 1 6.5 17H20M4 19.5V5A2.5 2.5 0 0 1 6.5 2.5H20v19H6.5A2.5 2.5 0 0 1 4 19.5z",
  subscriptions: "M20 12V22H4V12M22 7H2v5h20V7zM12 22V7M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7zM12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z",
  import:        "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12",
  categories:    "M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 0 1 0 2.828l-7 7a2 2 0 0 1-2.828 0l-7-7A2 2 0 0 1 3 12V7a4 4 0 0 1 4-4z",
  ebooks:        "M5 4.5A2.5 2.5 0 0 1 7.5 2H20v18H7.5A2.5 2.5 0 0 0 5 22.5m0-18v18m0-18H18",
  promos:        "M20 12 12 20 4 12l8-8 8 8zM9 9h.01M15 15h.01M8 16l8-8",
  sales:         "M3 3v18h18M7 15l4-4 3 3 5-6",
};

/* ─────────────────────────── nav items ─────────────────────────── */

type TabId = "dashboard" | "sales" | "applications" | "users" | "coaches" | "categories" | "submissions" | "programs" | "subscriptions" | "ebooks" | "promos" | "import";

interface NavItem {
  id: TabId;
  label: string;
  icon: keyof typeof ICONS;
  badge?: (data: AdminData) => number;
}

const NAV_ITEMS: NavItem[] = [
  { id: "dashboard",     label: "Vue d'ensemble",  icon: "dashboard" },
  { id: "applications",  label: "Candidatures",    icon: "applications", badge: (d) => d.metrics.pendingCoachApplications },
  { id: "users",         label: "Utilisateurs",    icon: "users" },
  { id: "coaches",       label: "Top coachs",      icon: "coaches" },
  { id: "sales",         label: "Ventes par coach", icon: "sales" },
  { id: "submissions",   label: "Dépôts",          icon: "submissions", badge: (d) => d.programSubmissions.filter((s) => s.status === "PENDING").length },
  { id: "programs",      label: "Programmes",      icon: "programs" },
  { id: "categories",    label: "Catégories",      icon: "categories" },
  { id: "subscriptions", label: "Abonnements",     icon: "subscriptions" },
  { id: "promos",        label: "Codes promo",      icon: "promos" },
  { id: "ebooks",        label: "Ebooks nutrition",icon: "ebooks" },
  { id: "import",        label: "Import PDF",      icon: "import" },
];

/* ─────────────────────────── section title ─────────────────────────── */

function SectionTitle({ eyebrow, title, subtitle }: { eyebrow?: string; title: string; subtitle?: string }) {
  return (
    <div className="mb-6 border-b border-white/6 pb-5">
      {eyebrow && <p className="font-mono text-[10px] uppercase tracking-[0.28em] text-[var(--accent)]">{eyebrow}</p>}
      <h2 className="mt-1 text-2xl font-black uppercase tracking-tighter text-white">{title}</h2>
      {subtitle && <p className="mt-1.5 text-sm text-slate-400">{subtitle}</p>}
    </div>
  );
}

function AdminDangerConfirmForm({
  action,
  title,
  description,
  submitLabel = "Confirmer la suppression",
}: {
  action: (formData: FormData) => void | Promise<void>;
  title: string;
  description: string;
  submitLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [checked, setChecked] = useState(false);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-full bg-rose-400/10 px-4 py-2 text-[10px] font-black uppercase tracking-widest text-rose-100 transition hover:bg-rose-400/15"
      >
        Supprimer
      </button>
    );
  }

  return (
    <form action={action} className="w-full rounded-[16px] border border-rose-400/20 bg-rose-400/[0.04] p-3 text-left lg:max-w-[260px]">
      <p className="text-xs font-black uppercase tracking-[0.16em] text-rose-100">{title}</p>
      <p className="mt-2 text-xs leading-5 text-slate-300">{description}</p>
      <label className="mt-3 flex items-start gap-2 text-xs text-slate-300">
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => setChecked(event.target.checked)}
          className="mt-0.5"
        />
        <span>Je confirme cette suppression définitive.</span>
      </label>
      <input type="hidden" name="confirmDeletion" value={checked ? "yes" : "no"} />
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setChecked(false);
          }}
          className="rounded-full border border-white/10 px-3 py-2 text-[10px] font-black uppercase tracking-widest text-slate-300 transition hover:border-white/20 hover:text-white"
        >
          Annuler
        </button>
        <button
          type="submit"
          disabled={!checked}
          className="rounded-full bg-rose-500/90 px-3 py-2 text-[10px] font-black uppercase tracking-widest text-white transition hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {submitLabel}
        </button>
      </div>
    </form>
  );
}

/* ─────────────────────────── panels ─────────────────────────── */

function DashboardPanel({ data }: { data: AdminData }) {
  const metrics = [
    { label: "Utilisateurs",       value: data.metrics.totalUsers },
    { label: "Abonnés",            value: data.metrics.totalSubscribers },
    { label: "Comptes coach",      value: data.metrics.totalCoachAccounts },
    { label: "Coachs validés",     value: data.metrics.approvedCoaches },
    { label: "Demandes en attente",value: data.metrics.pendingCoachApplications },
    { label: "Admins",             value: data.metrics.totalAdmins },
    { label: "Programmes",         value: data.metrics.totalPrograms },
    { label: "Publiés",            value: data.metrics.publishedPrograms },
    { label: "Masqués",            value: data.metrics.unpublishedPrograms },
    { label: "Abonnements",        value: data.metrics.totalSubscriptions },
    { label: "Séances totales",    value: data.metrics.totalSessions },
  ];

  return (
    <div>
      <SectionTitle eyebrow="Administration" title="Vue d'ensemble" subtitle="Métriques globales de la plateforme." />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {metrics.map((m) => (
          <div key={m.label} className="rounded-[18px] border border-white/5 bg-white/[0.02] p-4">
            <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-400">{m.label}</p>
            <div className="mt-2 font-mono text-3xl font-black tracking-tighter text-[var(--accent)]">{m.value}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ApplicationsPanel({ data }: { data: AdminData }) {
  const [feedback, setFeedback] = useState<Record<string, { status: string; message: string }>>({});

  async function handleReview(coachId: string, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Le bouton cliqué (status=APPROVED/REJECTED) n'est inclus dans FormData que si on précise le submitter.
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const formData = new FormData(event.currentTarget, submitter ?? undefined);
    const result = await adminReviewCoachApplicationAction(coachId, formData);
    setFeedback((prev) => ({ ...prev, [coachId]: { status: result.status, message: result.message ?? "" } }));
  }

  return (
    <div>
      <SectionTitle
        eyebrow="Validation coach"
        title="Candidatures à traiter"
        subtitle={`${data.coachApplications.length} candidature(s) hors statut approuvé.`}
      />
      <div className="space-y-4">
        {data.coachApplications.length ? (
          data.coachApplications.map((coach) => (
            <div key={coach.id} className="rounded-[20px] border border-white/6 bg-white/[0.01] p-5 lg:grid lg:grid-cols-[1.2fr_0.8fr] lg:gap-6">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  {coach.photoUrl && <img src={coach.photoUrl} alt="" className="h-12 w-12 rounded-full object-cover" />}
                  <h3 className="text-base font-bold text-white">{coach.displayName}</h3>
                  <span className={`rounded-full px-3 py-0.5 text-[10px] font-black uppercase ${coach.approvalStatus === "PENDING" ? "bg-amber-300/14 text-amber-100" : "bg-rose-400/12 text-rose-100"}`}>
                    {coach.approvalStatus === "PENDING" ? "En attente" : "Refusée"}
                  </span>
                  <span className="app-chip px-3 py-0.5 text-[10px] font-black uppercase text-slate-300">{coach.discipline}</span>
                </div>
                <p className="mt-1 font-mono text-[11px] uppercase text-slate-500">{coach.user.email}</p>
                <p className="mt-2 text-sm text-slate-300">{coach.headline}</p>
                <div className="mt-3 grid grid-cols-2 gap-2 text-xs xl:grid-cols-4">
                  {[
                    { label: "Expérience", value: `${coach.experienceYears} an(s)` },
                    { label: "Clients", value: coach.coachedClientsCount },
                    { label: "Ville", value: coach.city },
                    { label: "Tarif", value: formatPrice(PLATFORM_MONTHLY_PRICE) },
                  ].map((item) => (
                    <div key={item.label} className="rounded-[14px] border border-white/5 bg-white/[0.008] p-2.5">
                      <div className="text-[9px] uppercase tracking-[0.14em] text-slate-500">{item.label}</div>
                      <div className="mt-1 font-semibold text-white">{item.value}</div>
                    </div>
                  ))}
                </div>
                <div className="mt-3 text-sm text-slate-300">
                  <span className="font-semibold text-white">Spécialités : </span>{coach.specialities}
                </div>
                <div className="mt-3 rounded-[14px] border border-white/5 bg-white/[0.008] p-3 text-sm text-slate-300">
                  <div className="font-semibold text-white">Bio</div>
                  <p className="mt-1 whitespace-pre-wrap leading-6">{coach.bio}</p>
                </div>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <div className="rounded-[14px] border border-white/5 bg-white/[0.008] p-3 text-sm text-slate-300">
                    <div className="font-semibold text-white">Compétences</div>
                    <p className="mt-1 whitespace-pre-wrap">{coach.skills || "Non renseignées"}</p>
                  </div>
                  <div className="rounded-[14px] border border-white/5 bg-white/[0.008] p-3 text-sm text-slate-300">
                    <div className="font-semibold text-white">Diplômes</div>
                    <p className="mt-1 whitespace-pre-wrap">
                      {coach.diplomas
                        ? (() => {
                            try {
                              const diplomas = JSON.parse(coach.diplomas) as unknown;
                              return Array.isArray(diplomas) ? diplomas.join(", ") : coach.diplomas;
                            } catch {
                              return coach.diplomas;
                            }
                          })()
                        : "Non renseignés"}
                    </p>
                    {coach.diplomaFileUrl ? (
                      <a href={fileHref(coach.diplomaFileUrl)} target="_blank" rel="noreferrer" className="mt-2 inline-block text-xs font-bold uppercase tracking-wider text-[var(--accent)] hover:underline">
                        Ouvrir le justificatif
                      </a>
                    ) : <p className="mt-2 text-xs text-slate-500">Aucun justificatif joint</p>}
                  </div>
                </div>
                <div className="mt-3 rounded-[14px] border border-white/5 bg-white/[0.008] p-3 text-sm text-slate-300">
                  <div className="font-semibold text-white">Coordonnées</div>
                  <p className="mt-1">{coach.addressLine1 || "Adresse non renseignée"}</p>
                  <p className="mt-1">{[coach.postalCode, coach.city, coach.country].filter(Boolean).join(" ") || "Localisation non renseignée"}</p>
                  {coach.phone && <p className="mt-1">Téléphone : {coach.phone}</p>}
                  <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                    {[
                      ["Site", coach.websiteUrl],
                      ["Instagram", coach.instagramUrl],
                      ["TikTok", coach.tiktokUrl],
                      ["YouTube", coach.youtubeUrl],
                      ["LinkedIn", coach.linkedinUrl],
                    ].filter((item): item is [string, string] => Boolean(item[1])).map(([label, url]) => (
                      <a key={label} href={url} target="_blank" rel="noreferrer" className="text-[var(--accent)] hover:underline">
                        {label}
                      </a>
                    ))}
                  </div>
                </div>
                {coach.reviewNotes && (
                  <div className="mt-3 rounded-[14px] border border-white/5 bg-white/[0.01] p-3 text-sm text-slate-300">
                    <div className="font-semibold text-white">Dernier retour admin</div>
                    <p className="mt-1 whitespace-pre-wrap">{coach.reviewNotes}</p>
                  </div>
                )}
              </div>
              <div className="mt-4 lg:mt-0">
                <form onSubmit={(event) => handleReview(coach.id, event)} className="space-y-3">
                  <textarea name="reviewNotes" defaultValue={coach.reviewNotes || ""} className="field min-h-28" placeholder="Retour interne ou motif de refus…" />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <button type="submit" name="status" value="APPROVED" className="app-button-accent py-2.5 text-xs font-black uppercase tracking-widest transition hover:bg-white">
                      Valider
                    </button>
                    <button type="submit" name="status" value="REJECTED" className="rounded-full bg-rose-400/10 py-2.5 text-xs font-black uppercase tracking-widest text-rose-100 transition hover:bg-rose-400/15">
                      Refuser
                    </button>
                  </div>
                  {feedback[coach.id] ? (
                    <p className={`text-xs font-semibold ${feedback[coach.id].status === "success" ? "text-emerald-400" : "text-rose-400"}`}>
                      {feedback[coach.id].message}
                    </p>
                  ) : null}
                </form>
              </div>
            </div>
          ))
        ) : (
          <div className="rounded-[18px] border border-white/5 bg-white/[0.01] p-5 text-sm text-slate-400">
            Aucune candidature en attente ou refusée à traiter.
          </div>
        )}
      </div>
    </div>
  );
}

function UsersPanel({ data }: { data: AdminData }) {
  return (
    <div>
      <SectionTitle eyebrow="Comptes" title="Utilisateurs &amp; rôles" subtitle="Gérer les rôles des membres de la plateforme." />
      <div className="space-y-3">
        {data.users.map((member) => {
          const isLastAdmin = member.role === Role.ADMIN && data.metrics.totalAdmins <= 1;
          const allowedRoleOptions = member.coachProfile ? [Role.COACH] : [Role.USER, Role.COACH, Role.ADMIN];
          return (
            <div key={member.id} className="rounded-[18px] border border-white/5 bg-white/[0.01] p-4 lg:grid lg:grid-cols-[1fr_auto] lg:gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold uppercase tracking-tight text-white">{member.displayName}</span>
                  <span className="rounded-full bg-[var(--accent)] px-2.5 py-0.5 text-[9px] font-black uppercase text-black">{member.role}</span>
                  {member.coachProfile && (
                    <>
                      <span className="app-chip px-2.5 py-0.5 text-[9px] font-black uppercase text-slate-300">{member.coachProfile.discipline}</span>
                      <span className="app-chip px-2.5 py-0.5 text-[9px] font-black uppercase text-slate-300">{member.coachProfile.approvalStatus}</span>
                    </>
                  )}
                </div>
                <p className="mt-1 font-mono text-[11px] uppercase text-slate-500">{member.email}</p>
                <p className="mt-1 text-[11px] uppercase tracking-[0.14em] text-slate-600">Créé le {formatDate(member.createdAt)}</p>
              </div>
              <form action={adminUpdateUserRoleAction.bind(null, member.id)} className="mt-3 flex items-center gap-2 lg:mt-0">
                <select name="role" defaultValue={member.role} className="field text-xs font-black uppercase tracking-widest" disabled={isLastAdmin}>
                  {allowedRoleOptions.map((role) => (
                    <option key={role} value={role}>{role}</option>
                  ))}
                </select>
                <button type="submit" className="app-button-accent shrink-0 px-4 py-2.5 text-xs font-black uppercase tracking-widest disabled:cursor-not-allowed disabled:opacity-50" disabled={isLastAdmin}>
                  OK
                </button>
              </form>
              <div className="mt-3 lg:mt-0 lg:justify-self-end">
                <AdminDangerConfirmForm
                  action={adminDeleteUserAction.bind(null, member.id)}
                  title="Supprimer l'utilisateur"
                  description={`Le compte ${member.displayName} et toutes ses données liées seront supprimés.`}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function CoachesPanel({ data }: { data: AdminData }) {
  return (
    <div>
      <SectionTitle eyebrow="Coachs" title="Top coachs" subtitle="Coachs approuvés, triés par nombre d'abonnés." />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {data.coaches.map((coach) => (
          <div key={coach.id} className="rounded-[20px] border border-white/5 bg-white/[0.01] p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-bold uppercase tracking-tight text-white">{coach.displayName}</h3>
                <p className="font-mono text-[11px] uppercase text-slate-500">{coach.discipline}</p>
              </div>
              <Link href={`/coach/${coach.slug}`} className="shrink-0 rounded-full border border-white/10 px-3 py-1.5 text-[10px] font-black uppercase text-slate-300 transition hover:border-[var(--accent)] hover:text-[var(--accent)]">
                Voir
              </Link>
            </div>
            <div className="mt-4 grid grid-cols-3 gap-2 text-center text-[10px] uppercase tracking-[0.14em] text-slate-500">
              <div className="rounded-[14px] border border-white/4 bg-white/[0.008] p-2">
                <div className="font-mono text-xl font-black text-[var(--accent)]">{coach._count.subscriptions}</div>
                <div>Abonnés</div>
              </div>
              <div className="rounded-[14px] border border-white/4 bg-white/[0.008] p-2">
                <div className="font-mono text-xl font-black text-[var(--accent)]">{coach._count.programs}</div>
                <div>Programmes</div>
              </div>
              <div className="rounded-[14px] border border-white/4 bg-white/[0.008] p-2">
                <div className="font-mono text-base font-black text-[var(--accent)]">{formatPrice(PLATFORM_MONTHLY_PRICE)}</div>
                <div>Mensuel</div>
              </div>
            </div>
            <div className="mt-4 flex justify-end">
              <AdminDangerConfirmForm
                action={adminDeleteCoachAction.bind(null, coach.id)}
                title="Supprimer le coach"
                description={`Le profil coach ${coach.displayName} sera supprimé, ainsi que ses programmes et dépôts.`}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ─────────────────────────── ventes par coach ─────────────────────────── */

const MONTH_NAMES = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

function formatCents(cents: number) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(cents / 100);
}

function CoachSalesPanel({ data }: { data: AdminData }) {
  const { rows, totals, currentPeriod, previousPeriod } = data.coachSales;
  const [syncState, setSyncState] = useState<{ status: string; message?: string } | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const currentLabel = `${MONTH_NAMES[currentPeriod.month - 1]} ${currentPeriod.year}`;
  const previousLabel = `${MONTH_NAMES[previousPeriod.month - 1]} ${previousPeriod.year}`;

  async function sync() {
    setIsSyncing(true);
    setSyncState(null);
    try {
      setSyncState(await adminSyncStripePaymentsAction());
    } finally {
      setIsSyncing(false);
    }
  }

  return (
    <div>
      <SectionTitle
        eyebrow="Ventes"
        title="Ventes par coach"
        subtitle="Montants réellement encaissés par Stripe (TTC, après code promo). Chaque paiement revient au coach suivi par l'abonné pendant la période payée."
      />

      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        {[
          { label: `Ce mois (${currentLabel})`, value: totals.currentMonth },
          { label: `Mois précédent (${previousLabel})`, value: totals.previousMonth },
          { label: `Total (${totals.paymentsCount} paiement${totals.paymentsCount > 1 ? "s" : ""})`, value: totals.total },
        ].map((card) => (
          <div key={card.label} className="rounded-[20px] border border-white/5 bg-white/[0.01] p-4">
            <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">{card.label}</div>
            <div className="mt-2 font-mono text-2xl font-black text-[var(--accent)]">{formatCents(card.value)}</div>
          </div>
        ))}
      </div>

      <div className="overflow-x-auto rounded-[20px] border border-white/5 bg-white/[0.01]">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead>
            <tr className="border-b border-white/5 text-[10px] uppercase tracking-[0.16em] text-slate-500">
              <th className="px-4 py-3 font-bold">Coach</th>
              <th className="px-4 py-3 text-right font-bold">Ce mois</th>
              <th className="px-4 py-3 text-right font-bold">Mois précédent</th>
              <th className="px-4 py-3 text-right font-bold">Total</th>
              <th className="px-4 py-3 text-right font-bold">Paiements</th>
              <th className="px-4 py-3 text-right font-bold">Abonnés actifs</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.coachId ?? row.displayName} className="border-b border-white/[0.03] last:border-0">
                <td className="px-4 py-3">
                  {row.slug ? (
                    <Link href={`/coach/${row.slug}`} className="font-semibold text-white hover:text-[var(--accent)]">
                      {row.displayName}
                    </Link>
                  ) : (
                    <span className="font-semibold text-slate-400">{row.displayName}</span>
                  )}
                </td>
                <td className="px-4 py-3 text-right font-mono text-white">{formatCents(row.currentMonth)}</td>
                <td className="px-4 py-3 text-right font-mono text-slate-300">{formatCents(row.previousMonth)}</td>
                <td className="px-4 py-3 text-right font-mono font-bold text-[var(--accent)]">{formatCents(row.total)}</td>
                <td className="px-4 py-3 text-right font-mono text-slate-300">{row.paymentsCount}</td>
                <td className="px-4 py-3 text-right font-mono text-slate-300">{row.activeSubscribers}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-5 rounded-[20px] border border-white/5 bg-white/[0.01] p-4">
        <p className="text-xs leading-6 text-slate-400">
          Les nouveaux paiements s&apos;enregistrent automatiquement. Pour récupérer les paiements passés (ou un paiement manqué),
          synchronise avec Stripe : un paiement importé revient au coach actuel de l&apos;abonné. Les remboursements ne sont pas déduits.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={sync}
            disabled={isSyncing}
            className="app-button-accent px-4 py-2 text-[10px] font-black uppercase tracking-widest disabled:opacity-60"
          >
            {isSyncing ? "Synchronisation…" : "Synchroniser avec Stripe"}
          </button>
          {syncState?.message ? (
            <span className={`text-xs ${syncState.status === "error" ? "text-red-400" : "text-[var(--accent)]"}`}>{syncState.message}</span>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function SubmissionsPanel({ data }: { data: AdminData }) {
  const pending = data.programSubmissions.filter((s) => s.status === "PENDING");
  const processed = data.programSubmissions.filter((s) => s.status !== "PENDING");
  const [feedback, setFeedback] = useState<Record<string, { status: string; message: string }>>({});

  async function handleReview(submissionId: string, formData: FormData) {
    const result = await adminReviewProgramSubmissionAction({ status: "idle" }, formData);
    setFeedback((prev) => ({ ...prev, [submissionId]: { status: result.status, message: result.message ?? "" } }));
  }

  return (
    <div>
      <SectionTitle
        eyebrow="Dépôts de programmes"
        title="Programmes à valider"
        subtitle={`${pending.length} dépôt(s) en attente`}
      />

      {pending.length === 0 ? (
        <div className="rounded-[18px] border border-white/5 bg-white/[0.01] p-5 text-sm text-slate-400">
          Aucun dépôt en attente pour le moment.
        </div>
      ) : (
        <div className="space-y-5">
          {pending.map((sub) => {
            let equipment: string[] = [];
            try { equipment = JSON.parse(sub.equipment) as string[]; } catch { /* noop */ }
            const equipmentLabels = equipment.map((v) => EQUIPMENT_OPTIONS.find((o) => o.value === v)?.label ?? v).join(", ");

            return (
              <div key={sub.id} className="rounded-[20px] border border-amber-400/20 bg-amber-400/[0.03] p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-lg font-bold uppercase tracking-tight text-white">{sub.title}</h3>
                      <span className="rounded-full bg-amber-400/15 px-3 py-0.5 text-[10px] font-black uppercase text-amber-200">En attente</span>
                    </div>
                    <p className="mt-1 font-mono text-[11px] uppercase text-slate-400">Coach : {sub.coachName} · {formatDate(sub.createdAt)}</p>
                    <Link href={`/coach/${sub.coachSlug}`} target="_blank" className="mt-1 inline-flex text-xs text-[var(--accent)] hover:underline">→ Page publique du coach</Link>
                  </div>
                  {sub.coverImageUrl && (
                    <a href={sub.coverImageUrl} target="_blank" rel="noreferrer">
                      <img src={sub.coverImageUrl} alt="Couverture" className="h-16 w-24 rounded-[12px] object-cover ring-1 ring-white/10 transition hover:ring-[var(--accent)]" />
                    </a>
                  )}
                </div>
                <p className="mt-3 text-sm text-slate-300">{sub.description}</p>
                <div className="mt-3 flex flex-wrap gap-2 text-[11px] font-bold uppercase tracking-[0.12em] text-slate-500">
                  <span className="app-chip px-2.5 py-1">{programLevelLabels[sub.level as keyof typeof programLevelLabels]}</span>
                  <span className="app-chip px-2.5 py-1">{sub.durationMonths} mois</span>
                  <span className="app-chip px-2.5 py-1">{sub.sessionsPerWeek} séances/sem.</span>
                  <span className="app-chip px-2.5 py-1">{sub.avgSessionMinutes} min/séance</span>
                  {equipmentLabels && <span className="app-chip px-2.5 py-1">{equipmentLabels}</span>}
                  {sub.equipmentFreeText && <span className="app-chip px-2.5 py-1">{sub.equipmentFreeText}</span>}
                </div>
                {sub.pdfs.length > 0 ? (
                  <div className="mt-4 space-y-2">
                    <p className="text-xs font-semibold uppercase tracking-wider text-white/50">PDFs ({sub.pdfs.length}/{sub.durationMonths} mois)</p>
                    {sub.pdfs.map((pdf) => (
                      <div key={pdf.id} className="flex items-center gap-3 rounded-[14px] border border-white/8 bg-white/[0.02] px-4 py-2">
                        <span className="text-base">📄</span>
                        <span className="flex-1 text-xs font-medium text-white/70">Mois {pdf.monthNumber}</span>
                        <a href={fileHref(pdf.pdfUrl)} target="_blank" rel="noreferrer" className="rounded-full bg-[var(--accent)] px-3 py-1 text-[10px] font-black uppercase text-black transition hover:opacity-90">Ouvrir</a>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-3 text-xs text-amber-400/70">⚠️ Aucun PDF déposé</p>
                )}
                <div className="mt-5 grid gap-4 rounded-[16px] border border-white/5 bg-white/[0.02] p-4 lg:grid-cols-2">
                  <form action={(formData) => handleReview(sub.id, formData)} className="space-y-3">
                    <input type="hidden" name="submissionId" value={sub.id} />
                    <input type="hidden" name="status" value="APPROVED" />
                    <input name="adminNotes" className="field text-sm" placeholder="Note admin (optionnel)…" />
                    <button type="submit" className="rounded-full bg-emerald-500 px-5 py-2 text-xs font-black uppercase tracking-wider text-white transition hover:bg-emerald-400">✓ Approuver et publier</button>
                  </form>
                  <form action={(formData) => handleReview(sub.id, formData)} className="space-y-3">
                    <input type="hidden" name="submissionId" value={sub.id} />
                    <input type="hidden" name="status" value="REJECTED" />
                    <input name="adminNotes" className="field text-sm" placeholder="Motif de refus…" />
                    <button type="submit" className="rounded-full bg-rose-500/80 px-5 py-2 text-xs font-black uppercase tracking-wider text-white transition hover:bg-rose-500">✕ Refuser</button>
                  </form>
                  {feedback[sub.id] ? (
                    <p className={`text-xs font-semibold lg:col-span-2 ${feedback[sub.id].status === "success" ? "text-emerald-400" : "text-rose-400"}`}>
                      {feedback[sub.id].message}
                    </p>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {processed.length > 0 && (
        <details className="mt-6 rounded-[18px] border border-white/6 bg-white/[0.008]">
          <summary className="cursor-pointer select-none px-5 py-4 text-sm font-semibold text-white/60 hover:text-white">
            Dépôts traités ({processed.length})
          </summary>
          <div className="space-y-3 border-t border-white/5 p-5">
            {processed.map((sub) => (
              <div key={sub.id} className={`rounded-[14px] border px-4 py-3 ${sub.status === "APPROVED" ? "border-emerald-400/15 bg-emerald-400/[0.03]" : "border-rose-400/15 bg-rose-400/[0.03]"}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-white">{sub.title}</span>
                    <span className="ml-3 text-xs text-slate-400">{sub.coachName}</span>
                  </div>
                  <span className={`rounded-full px-3 py-0.5 text-[10px] font-black uppercase ${sub.status === "APPROVED" ? "bg-emerald-400/15 text-emerald-200" : "bg-rose-400/15 text-rose-200"}`}>
                    {sub.status === "APPROVED" ? "Approuvé" : "Refusé"}
                  </span>
                </div>
                {sub.adminNotes && <p className="mt-1.5 text-xs text-slate-400">Note : {sub.adminNotes}</p>}
                {sub.pdfs.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {sub.pdfs.map((pdf) => (
                      <a key={pdf.id} href={fileHref(pdf.pdfUrl)} target="_blank" rel="noreferrer" className="text-xs text-[var(--accent)] hover:underline">📄 Mois {pdf.monthNumber}</a>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

function ProgramsPanel({ data }: { data: AdminData }) {
  const [feedback, setFeedback] = useState<Record<string, { status: string; message: string }>>({});

  async function handleTogglePublish(programId: string) {
    const result = await adminToggleProgramPublishAction(programId);
    setFeedback((prev) => ({ ...prev, [programId]: { status: result.status, message: result.message ?? "" } }));
  }

  return (
    <div>
      <SectionTitle eyebrow="Catalogue" title="Programmes" subtitle="Publier ou masquer les programmes de la plateforme." />
      <div className="space-y-3">
        {data.programs.map((program) => (
          <div key={program.id} className="rounded-[18px] border border-white/5 bg-white/[0.01] p-4 lg:grid lg:grid-cols-[1fr_auto] lg:gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-bold uppercase tracking-tight text-white">{program.title}</h3>
                <span className={`rounded-full px-2.5 py-0.5 text-[9px] font-black uppercase ${program.isPublished ? "bg-[var(--accent)] text-black" : "bg-slate-800 text-slate-200"}`}>
                  {program.isPublished ? "Publié" : "Masqué"}
                </span>
              </div>
              <p className="mt-1 font-mono text-[11px] uppercase text-slate-500">{program.coachName}</p>
              <p className="mt-2 line-clamp-2 text-sm text-slate-400">{program.description}</p>
              <div className="mt-2 flex flex-wrap gap-3 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-600">
                <span>{program._count.workoutSessions} séances</span>
                <span>{program.totalDurationMinutes} min</span>
                {program.pdfUrl && <span>PDF</span>}
                <span>Màj {formatDate(program.updatedAt)}</span>
              </div>
              {feedback[program.id] ? (
                <p className={`mt-2 text-xs font-semibold ${feedback[program.id].status === "success" ? "text-emerald-400" : "text-rose-400"}`}>
                  {feedback[program.id].message}
                </p>
              ) : null}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2 lg:mt-0 lg:flex-col lg:items-end">
              <button
                type="button"
                onClick={() => handleTogglePublish(program.id)}
                className="app-button-accent px-4 py-2 text-[10px] font-black uppercase tracking-widest transition hover:bg-white"
              >
                {program.isPublished ? "Dépublier" : "Publier"}
              </button>
              <Link href={`/programmes/${program.id}`} className="app-button-ghost px-4 py-2 text-center text-[10px] font-black uppercase tracking-widest text-slate-100 transition hover:border-[var(--accent)] hover:text-[var(--accent)]">
                Ouvrir
              </Link>
              {program.pdfUrl && (
                <Link href={fileHref(program.pdfUrl)} target="_blank" className="app-button-ghost px-4 py-2 text-center text-[10px] font-black uppercase tracking-widest text-slate-100 transition hover:border-[var(--accent)] hover:text-[var(--accent)]">
                  PDF
                </Link>
              )}
              <AdminDangerConfirmForm
                action={adminDeleteProgramAction.bind(null, program.id)}
                title="Supprimer le programme"
                description={`Le programme ${program.title} sera supprimé définitivement.`}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function SubscriptionsPanel({ data }: { data: AdminData }) {
  return (
    <div>
      <SectionTitle eyebrow="Facturation" title="Abonnements" subtitle="Historique des abonnements actifs et terminés." />
      <div className="space-y-3">
        {data.subscriptions.map((sub) => (
          <div key={sub.id} className="rounded-[18px] border border-white/5 bg-white/[0.01] p-4 lg:grid lg:grid-cols-[1fr_auto] lg:gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold uppercase tracking-tight text-white">{sub.subscriberName}</span>
                <span className={`rounded-full px-2.5 py-0.5 text-[9px] font-black uppercase ${sub.cancelAtPeriodEnd ? "bg-rose-900/40 text-rose-100" : "bg-[var(--accent)] text-black"}`}>
                  {sub.cancelAtPeriodEnd ? "Fin de période" : "Actif"}
                </span>
              </div>
              <p className="mt-1 font-mono text-[11px] uppercase text-slate-500">Coach : {sub.coachName}</p>
              <div className="mt-2 flex flex-wrap gap-3 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-600">
                <span>Début : {formatDate(sub.startedAt)}</span>
                <span>Fin : {formatDate(sub.currentPeriodEnd)}</span>
              </div>
            </div>
            <form action={adminDeleteSubscriptionAction.bind(null, sub.id)} className="mt-3 lg:mt-0 lg:self-start">
              <button type="submit" className="rounded-full bg-rose-400/10 px-4 py-2 text-[10px] font-black uppercase tracking-widest text-rose-100 transition hover:bg-rose-400/15">
                Supprimer
              </button>
            </form>
          </div>
        ))}
      </div>
    </div>
  );
}

function CategoriesPanel({ data }: { data: AdminData }) {
  const [createState, setCreateState] = useState<{ status: string; message: string } | null>(null);

  async function handleCreate(formData: FormData) {
    const result = await adminCreateCategoryAction(
      { status: "idle", message: "" },
      formData,
    );
    setCreateState({ status: result.status, message: result.message ?? "" });
  }

  return (
    <div>
      <SectionTitle
        eyebrow="Disciplines"
        title="Catégories de coachs"
        subtitle="Créer les catégories officielles et assigner les coachs approuvés."
      />

      {/* Create category */}
      <div className="mb-8 rounded-[20px] border border-white/5 bg-white/[0.01] p-5">
        <p className="mb-3 text-xs font-bold uppercase tracking-[0.2em] text-white/50">Nouvelle catégorie</p>
        <form action={handleCreate} className="flex flex-wrap items-center gap-3">
          <input
            name="name"
            required
            placeholder="Ex : Fitness, Boxe, Yoga…"
            className="field flex-1 min-w-[200px]"
          />
          <button type="submit" className="app-button-accent shrink-0 px-5 py-2.5 text-xs font-black uppercase tracking-widest">
            Créer
          </button>
        </form>
        {createState && (
          <p className={`mt-2 text-xs font-semibold ${createState.status === "success" ? "text-emerald-400" : "text-rose-400"}`}>
            {createState.message}
          </p>
        )}
      </div>

      {/* Category list */}
      <div className="mb-8">
        <p className="mb-3 text-xs font-bold uppercase tracking-[0.2em] text-white/50">
          Catégories existantes ({data.categories.length})
        </p>
        {data.categories.length === 0 ? (
          <div className="rounded-[18px] border border-white/5 bg-white/[0.01] p-5 text-sm text-slate-400">
            Aucune catégorie créée pour le moment.
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {data.categories.map((cat) => (
              <div key={cat.id} className="flex items-center justify-between gap-3 rounded-[18px] border border-white/5 bg-white/[0.01] p-4">
                <div>
                  <p className="font-bold uppercase tracking-tight text-white">{cat.name}</p>
                  <p className="mt-0.5 font-mono text-[10px] uppercase text-slate-500">
                    {cat.coachCount} coach{cat.coachCount !== 1 ? "s" : ""}
                  </p>
                </div>
                <form action={adminDeleteCategoryAction.bind(null, cat.id)}>
                  <button
                    type="submit"
                    className="rounded-full bg-rose-400/10 px-3 py-1.5 text-[10px] font-black uppercase tracking-widest text-rose-100 transition hover:bg-rose-400/20"
                    title="Supprimer la catégorie"
                  >
                    Suppr.
                  </button>
                </form>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Assign coaches */}
      <div>
        <p className="mb-3 text-xs font-bold uppercase tracking-[0.2em] text-white/50">
          Assigner une catégorie aux coachs
        </p>
        {data.coachOptions.filter((c) => c.approvalStatus === "APPROVED").length === 0 ? (
          <div className="rounded-[18px] border border-white/5 bg-white/[0.01] p-5 text-sm text-slate-400">
            Aucun coach approuvé.
          </div>
        ) : (
          <div className="space-y-3">
            {data.coachOptions
              .filter((c) => c.approvalStatus === "APPROVED")
              .map((coach) => (
                <div
                  key={coach.id}
                  className="rounded-[18px] border border-white/5 bg-white/[0.01] p-4 lg:grid lg:grid-cols-[1fr_auto] lg:gap-4"
                >
                  <div>
                    <p className="font-bold uppercase tracking-tight text-white">{coach.displayName}</p>
                    <p className="mt-0.5 font-mono text-[10px] uppercase text-slate-500">
                      Discipline déclarée : {coach.discipline}
                    </p>
                    {coach.categoryName && (
                      <span className="mt-1 inline-block rounded-full bg-[var(--accent)]/15 px-2.5 py-0.5 text-[10px] font-black uppercase text-[var(--accent)]">
                        {coach.categoryName}
                      </span>
                    )}
                  </div>
                  <form action={adminAssignCoachCategoryAction.bind(null, coach.id)} className="mt-3 flex items-center gap-2 lg:mt-0">
                    <select name="categoryId" defaultValue={coach.categoryId ?? ""} className="field text-xs">
                      <option value="">— Aucune —</option>
                      {data.categories.map((cat) => (
                        <option key={cat.id} value={cat.id}>{cat.name}</option>
                      ))}
                    </select>
                    <button type="submit" className="app-button-accent shrink-0 px-4 py-2.5 text-xs font-black uppercase tracking-widest">
                      OK
                    </button>
                  </form>
                </div>
              ))}
          </div>
        )}
      </div>
    </div>
  );
}

function ImportPanel({ data }: { data: AdminData }) {
  return (
    <div>
      <SectionTitle eyebrow="Import PDF" title="Attribuer un programme" subtitle="Importer un PDF et l'assigner directement à un coach approuvé." />
      <div className="grid gap-5 lg:grid-cols-[1.1fr_0.9fr]">
        <div className="rounded-[20px] border border-white/5 bg-white/[0.01] p-5">
          <AdminUploadProgramForm coachOptions={data.coachOptions} />
        </div>
        <div className="rounded-[20px] border border-white/5 bg-white/[0.01] p-5 space-y-3 text-sm text-slate-400">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-white/50">Règle métier</p>
          <p>Chaque import crée un programme standard rattaché au <strong className="text-white">coach sélectionné</strong>.</p>
          <p>Le programme apparaît dans la page publique du coach et reste pilotable depuis ce back office.</p>
          <p>Le PDF est stocké dans <span className="font-mono text-[var(--accent)]">public/uploads/programs</span> et peut être masqué via le statut de publication.</p>
        </div>
      </div>
    </div>
  );
}

function NutritionEbooksPanel({ data }: { data: AdminData }) {
  const [state, setState] = useState<{ status: string; message: string } | null>(null);

  // Utilise onSubmit + preventDefault plutôt que la prop "action" : React réinitialise
  // automatiquement un <form action={...}> après tout appel qui ne lève pas d'exception,
  // y compris quand le serveur renvoie un statut "error" (ex : titre trop court, PDF manquant).
  // Ça effaçait titre/description/photos dès la moindre erreur de saisie. On ne réinitialise
  // désormais qu'en cas de succès, et uniquement pour le formulaire d'ajout.
  function handleSubmit(isCreateForm: boolean) {
    return async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const form = event.currentTarget;
      const formData = new FormData(form);
      const result = await adminSaveNutritionEbookAction({ status: "idle" }, formData);
      setState({ status: result.status, message: result.message ?? "" });
      if (result.status === "success" && isCreateForm) {
        form.reset();
      }
    };
  }

  return (
    <div>
      <SectionTitle
        eyebrow="Bibliothèque nutrition"
        title="Ebooks nutrition"
        subtitle="Ajouter, renommer, décrire et remplacer les ebooks visibles côté abonnés."
      />

      <div className="mb-8 rounded-[20px] border border-white/5 bg-white/[0.01] p-5">
        <p className="mb-3 text-xs font-bold uppercase tracking-[0.2em] text-white/50">Ajouter un ebook</p>
        <form onSubmit={handleSubmit(true)} className="grid gap-3 lg:grid-cols-2">
          <input name="title" required placeholder="Titre affiché" className="field" />
          <input name="eyebrow" placeholder="Label court (ex : Sèche, Masse, Nutrition)" className="field" />
          <textarea name="description" required placeholder="Description visible dans la bibliothèque" className="field min-h-28 lg:col-span-2" />
          <input name="sortOrder" type="number" min={0} defaultValue={data.nutritionEbooks.length + 1} className="field" />
          <input name="ebookFile" type="file" accept="application/pdf,.pdf" className="field file:mr-3 file:rounded-full file:border-0 file:bg-[var(--accent)] file:px-3 file:py-1.5 file:text-xs file:font-black file:text-black" />
          <input name="coverImageFile" type="file" accept="image/*" className="field file:mr-3 file:rounded-full file:border-0 file:bg-[var(--accent)] file:px-3 file:py-1.5 file:text-xs file:font-black file:text-black" />
          <div className="lg:col-span-2 flex items-center gap-3">
            <button type="submit" className="app-button-accent px-5 py-2.5 text-xs font-black uppercase tracking-widest">
              Ajouter l'ebook
            </button>
            {state ? (
              <p className={`text-xs font-semibold ${state.status === "success" ? "text-emerald-400" : "text-rose-400"}`}>
                {state.message}
              </p>
            ) : null}
          </div>
        </form>
      </div>

      <div className="space-y-4">
        {data.nutritionEbooks.length === 0 ? (
          <div className="rounded-[18px] border border-white/5 bg-white/[0.01] p-5 text-sm text-slate-400">
            Aucun ebook nutritionnel enregistré pour le moment.
          </div>
        ) : (
          data.nutritionEbooks.map((ebook) => (
            <div key={ebook.id} className="rounded-[20px] border border-white/5 bg-white/[0.01] p-5">
              <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                {ebook.coverImageUrl ? <img src={ebook.coverImageUrl} alt="" className="h-20 w-32 rounded-[12px] object-cover" /> : null}
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-bold uppercase tracking-tight text-white">{ebook.title}</h3>
                    {ebook.eyebrow ? (
                      <span className="rounded-full bg-[var(--accent)]/15 px-2.5 py-0.5 text-[10px] font-black uppercase text-[var(--accent)]">
                        {ebook.eyebrow}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 font-mono text-[11px] uppercase text-slate-500">{ebook.fileName}</p>
                  <div className="mt-2 flex flex-wrap gap-3 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-600">
                    <span>Ordre {ebook.sortOrder}</span>
                    <span>{ebook.chosenCount} choix utilisateur{ebook.chosenCount > 1 ? "s" : ""}</span>
                    <span>Màj {formatDate(ebook.updatedAt)}</span>
                  </div>
                </div>
                <a href={fileHref(ebook.fileUrl)} target="_blank" rel="noreferrer" className="app-button-ghost px-4 py-2 text-[10px] font-black uppercase tracking-widest text-slate-100 transition hover:border-[var(--accent)] hover:text-[var(--accent)]">
                  Ouvrir le PDF
                </a>
              </div>

              <div className="grid gap-3 lg:grid-cols-2">
                <form onSubmit={handleSubmit(false)} className="grid gap-3 lg:col-span-2 lg:grid-cols-2">
                <input type="hidden" name="ebookId" value={ebook.id} />
                <input type="hidden" name="currentFileName" value={ebook.fileName} />
                <input type="hidden" name="currentFileUrl" value={ebook.fileUrl} />
                <input type="hidden" name="currentCoverImageUrl" value={ebook.coverImageUrl ?? ""} />
                <input name="title" defaultValue={ebook.title} required className="field" />
                <input name="eyebrow" defaultValue={ebook.eyebrow ?? ""} className="field" />
                <textarea name="description" defaultValue={ebook.description} required className="field min-h-28 lg:col-span-2" />
                <input name="sortOrder" type="number" min={0} defaultValue={ebook.sortOrder} className="field" />
                <input name="ebookFile" type="file" accept="application/pdf,.pdf" className="field file:mr-3 file:rounded-full file:border-0 file:bg-[var(--accent)] file:px-3 file:py-1.5 file:text-xs file:font-black file:text-black" />
                <input name="coverImageFile" type="file" accept="image/*" className="field file:mr-3 file:rounded-full file:border-0 file:bg-[var(--accent)] file:px-3 file:py-1.5 file:text-xs file:font-black file:text-black" />
                <div className="lg:col-span-2 flex flex-wrap items-center gap-3 pt-1">
                  <button type="submit" className="app-button-accent px-5 py-2.5 text-xs font-black uppercase tracking-widest">
                    Enregistrer les modifications
                  </button>
                </div>
                </form>
                <div className="lg:col-span-2 flex justify-end pt-1">
                  <AdminDangerConfirmForm
                    action={adminDeleteNutritionEbookAction.bind(null, ebook.id)}
                    title="Supprimer l'ebook"
                    description={`L'ebook ${ebook.title} sera supprimé du back office et de la bibliothèque.`}
                  />
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function PromoCodesPanel({ data }: { data: AdminData }) {
  const [feedback, setFeedback] = useState<{ status: string; message: string } | null>(null);

  function handleSave(isCreateForm: boolean) {
    return async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const form = event.currentTarget;
      const formData = new FormData(form);
      const result = await adminSavePromoCodeAction({ status: "idle" }, formData);
      setFeedback({ status: result.status, message: result.message ?? "" });
      if (result.status === "success" && isCreateForm) {
        form.reset();
      }
    };
  }

  async function handleDelete(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const result = await adminDeletePromoCodeAction({ status: "idle" }, formData);
    setFeedback({ status: result.status, message: result.message ?? "" });
  }

  return (
    <div>
      <SectionTitle eyebrow="Tarification" title="Codes promo" subtitle="Gère la remise, les offres concernées et sa date de fin." />
      {feedback ? (
        <p className={`mb-3 text-xs font-semibold ${feedback.status === "success" ? "text-emerald-400" : "text-rose-400"}`}>
          {feedback.message}
        </p>
      ) : null}
      <form onSubmit={handleSave(true)} className="mb-6 grid gap-4 rounded-[18px] border border-white/6 bg-white/[0.02] p-5 md:grid-cols-2">
        <label className="text-xs font-semibold uppercase tracking-wider text-slate-400">Code<input name="code" required minLength={3} maxLength={40} className="field mt-2 uppercase" placeholder="LANCEMENT100T" /></label>
        <label className="text-xs font-semibold uppercase tracking-wider text-slate-400">Remise en euros<input name="amountOffEuros" required type="number" min="0.01" max="49.90" step="0.01" defaultValue="10.00" className="field mt-2" /></label>
        <label className="text-xs font-semibold uppercase tracking-wider text-slate-400">Valide jusqu’au<input name="validUntil" type="date" className="field mt-2" /></label>
        <fieldset className="space-y-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
          <legend>Offres éligibles</legend>
          <label className="flex items-center gap-2 normal-case tracking-normal text-slate-200"><input name="eligiblePlans" type="checkbox" value="ESSENTIELLE_ANNUELLE" /> ONE à 19,90 €</label>
          <label className="flex items-center gap-2 normal-case tracking-normal text-slate-200"><input name="eligiblePlans" type="checkbox" value="ESSENTIELLE" defaultChecked /> PLUS à 29,90 €</label>
        </fieldset>
        <button type="submit" className="rounded-full bg-[var(--accent)] px-5 py-2.5 text-xs font-black uppercase tracking-wider text-black md:col-span-2 md:justify-self-start">Créer le code</button>
      </form>
      <div className="space-y-4">
        {data.promoCodes.map((promoCode) => (
          <div key={promoCode.id} className="rounded-[18px] border border-white/6 bg-white/[0.01] p-5">
            <form onSubmit={handleSave(false)} className="grid gap-3 md:grid-cols-[1fr_130px_180px_1.2fr_auto] md:items-end">
              <input type="hidden" name="promoCodeId" value={promoCode.id} />
              <label className="text-xs text-slate-400">Code<input name="code" required defaultValue={promoCode.code} className="field mt-1 uppercase" /></label>
              <label className="text-xs text-slate-400">Remise (€)<input name="amountOffEuros" required type="number" min="0.01" max="49.90" step="0.01" defaultValue={(promoCode.amountOff / 100).toFixed(2)} className="field mt-1" /></label>
              <label className="text-xs text-slate-400">Fin de validité<input name="validUntil" type="date" defaultValue={promoCode.validUntil ? new Date(promoCode.validUntil).toISOString().slice(0, 10) : ""} className="field mt-1" /></label>
              <fieldset className="flex flex-wrap gap-3 pb-2 text-xs text-slate-200">
                <label><input name="eligiblePlans" type="checkbox" value="ESSENTIELLE_ANNUELLE" defaultChecked={promoCode.eligiblePlans.includes("ESSENTIELLE_ANNUELLE")} className="mr-1.5" />ONE</label>
                <label><input name="eligiblePlans" type="checkbox" value="ESSENTIELLE" defaultChecked={promoCode.eligiblePlans.includes("ESSENTIELLE")} className="mr-1.5" />PLUS</label>
              </fieldset>
              <button type="submit" className="rounded-full border border-[var(--accent)]/40 px-4 py-2 text-xs font-black uppercase text-[var(--accent)]">Modifier</button>
            </form>
            <form onSubmit={handleDelete} className="mt-3 flex justify-end">
              <input type="hidden" name="promoCodeId" value={promoCode.id} />
              <button type="submit" className="text-xs font-semibold text-rose-300 hover:text-rose-200">Supprimer</button>
            </form>
          </div>
        ))}
        {data.promoCodes.length === 0 && <p className="text-sm text-slate-400">Aucun code promo configuré.</p>}
      </div>
    </div>
  );
}

/* ─────────────────────────── main component ─────────────────────────── */

export function AdminBackoffice({ data }: { data: AdminData }) {
  const [activeTab, setActiveTab] = useState<TabId>("dashboard");

  const pendingApplications = data.metrics.pendingCoachApplications;
  const pendingSubmissions = data.programSubmissions.filter((s) => s.status === "PENDING").length;

  const getBadge = (item: NavItem) => {
    if (!item.badge) return 0;
    return item.badge(data);
  };

  return (
    <div className="flex min-h-[calc(100vh-57px)]">
      {/* ── Sidebar ── */}
      <aside className="sticky top-[57px] hidden h-[calc(100vh-57px)] w-56 shrink-0 flex-col border-r border-white/6 bg-[#0a0a0a] lg:flex xl:w-60">
        {/* Branding */}
        <div className="border-b border-white/6 px-5 py-5">
          <p className="font-mono text-[9px] uppercase tracking-[0.3em] text-[var(--accent)]">Back Office</p>
          <p className="mt-0.5 text-sm font-black uppercase tracking-widest text-white">100T Admin</p>
        </div>

        {/* Nav */}
        <nav className="flex-1 overflow-y-auto py-3">
          {NAV_ITEMS.map((item) => {
            const badge = getBadge(item);
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`flex w-full items-center gap-3 px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-[0.14em] transition-all ${
                  isActive
                    ? "bg-[var(--accent)]/10 text-[var(--accent)]"
                    : "text-slate-400 hover:bg-white/4 hover:text-white"
                }`}
              >
                <span className={`shrink-0 ${isActive ? "text-[var(--accent)]" : "text-slate-600"}`}>
                  <Icon path={ICONS[item.icon]} />
                </span>
                <span className="flex-1 truncate">{item.label}</span>
                {badge > 0 && (
                  <span className="ml-auto shrink-0 rounded-full bg-[var(--accent)] px-2 py-0.5 text-[9px] font-black text-black">
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Footer links */}
        <div className="border-t border-white/6 p-4 space-y-2">
          <Link href="/" className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500 transition hover:text-slate-300">
            <Icon path="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" className="h-3.5 w-3.5" />
            Marketplace
          </Link>
          <Link href="/coach-studio" className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500 transition hover:text-slate-300">
            <Icon path="M12 20h9M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" className="h-3.5 w-3.5" />
            Studio coach
          </Link>
        </div>
      </aside>

      {/* ── Mobile top tabs ── */}
      <div className="flex w-full flex-col lg:flex-1">
        <div className="flex overflow-x-auto border-b border-white/6 bg-[#0a0a0a] px-2 py-1 lg:hidden">
          {NAV_ITEMS.map((item) => {
            const badge = getBadge(item);
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`relative flex shrink-0 items-center gap-1.5 px-3 py-2.5 text-[10px] font-black uppercase tracking-[0.12em] transition-colors ${
                  isActive ? "text-[var(--accent)]" : "text-slate-500 hover:text-slate-300"
                }`}
              >
                {item.label}
                {badge > 0 && (
                  <span className="rounded-full bg-[var(--accent)] px-1.5 py-0.5 text-[8px] font-black text-black">{badge}</span>
                )}
                {isActive && <span className="absolute bottom-0 left-0 right-0 h-[2px] rounded-full bg-[var(--accent)]" />}
              </button>
            );
          })}
        </div>

        {/* ── Content ── */}
        <main className="flex-1 overflow-y-auto p-5 lg:p-8">
          {activeTab === "dashboard"     && <DashboardPanel data={data} />}
          {activeTab === "applications"  && <ApplicationsPanel data={data} />}
          {activeTab === "users"         && <UsersPanel data={data} />}
          {activeTab === "coaches"       && <CoachesPanel data={data} />}
          {activeTab === "sales"         && <CoachSalesPanel data={data} />}
          {activeTab === "categories"    && <CategoriesPanel data={data} />}
          {activeTab === "submissions"   && <SubmissionsPanel data={data} />}
          {activeTab === "programs"      && <ProgramsPanel data={data} />}
          {activeTab === "subscriptions" && <SubscriptionsPanel data={data} />}
          {activeTab === "promos"        && <PromoCodesPanel data={data} />}
          {activeTab === "ebooks"        && <NutritionEbooksPanel data={data} />}
          {activeTab === "import"        && <ImportPanel data={data} />}
        </main>
      </div>
    </div>
  );
}
