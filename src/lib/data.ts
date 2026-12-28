import "server-only";

import { readdir } from "node:fs/promises";
import path from "node:path";

import { PLAN_MONTHLY_LIMIT } from "@/lib/domain";
import { NUTRITION_EBOOK_METADATA } from "@/lib/nutrition-ebooks";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { stripe } from "@/lib/stripe";
import { uploadDirectory } from "@/lib/storage";
import { fileHref, fullName, getSelectionPeriod, getUnlockedMonths, pickPublishedSubmission } from "@/lib/utils";

// Dossier dédié des PDF d'ebooks nutrition, distinct de "uploads/pdfs" (PDF de programmes coach) :
// un dossier partagé faisait que chaque PDF déposé par un coach était auto-enregistré comme ebook.
const NUTRITION_EBOOKS_PUBLIC_DIR = "/uploads/nutrition-ebooks";
const NUTRITION_EBOOKS_DIRECTORIES = [
  uploadDirectory("nutrition-ebooks"),
  path.join(process.cwd(), "public", "uploads", "nutrition-ebooks"),
];

// Safety net for missed/delayed Stripe webhooks: if the user paid (Stripe has an active
// subscription for them) but our local Subscription row is missing or stale, pull the
// truth directly from Stripe and sync it, instead of showing the user as unsubscribed.
async function reconcileSubscriptionFromStripe(userId: string) {
  const localSub = await prisma.subscription.findUnique({
    where: { subscriberId: userId },
    select: { currentPeriodEnd: true, cancelAtPeriodEnd: true },
  });

  if (localSub && localSub.currentPeriodEnd > new Date() && !localSub.cancelAtPeriodEnd) {
    return;
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { stripeCustomerId: true },
  });

  if (!user?.stripeCustomerId) return;

  let stripeSubscriptions;
  try {
    stripeSubscriptions = await stripe.subscriptions.list({
      customer: user.stripeCustomerId,
      status: "all",
      limit: 10,
    });
  } catch (err) {
    console.error("Impossible de vérifier les abonnements Stripe :", err);
    return;
  }

  const candidate = stripeSubscriptions.data
    .filter((sub) => ["active", "trialing", "past_due"].includes(sub.status))
    .sort((a, b) => b.created - a.created)[0];

  if (!candidate) return;

  const { userId: metaUserId, coachId, plan, commitmentMonths } = candidate.metadata ?? {};
  if (metaUserId !== userId) return;

  const firstItem = candidate.items.data[0];
  const currentPeriodEnd = firstItem
    ? new Date(firstItem.current_period_end * 1000)
    : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

  const commitmentMonthsNum = commitmentMonths ? parseInt(commitmentMonths, 10) : 0;
  const subscriptionStart = new Date(candidate.start_date * 1000);
  const commitmentEndDate =
    commitmentMonthsNum > 0
      ? new Date(
          subscriptionStart.getFullYear(),
          subscriptionStart.getMonth() + commitmentMonthsNum,
          subscriptionStart.getDate(),
        )
      : null;

  await prisma.subscription.upsert({
    where: { subscriberId: userId },
    update: {
      coachId: coachId ?? null,
      plan: plan ?? "ESSENTIELLE",
      stripeSubscriptionId: candidate.id,
      status: candidate.status,
      currentPeriodEnd,
      cancelAtPeriodEnd: candidate.cancel_at_period_end,
      pendingCoachId: null,
      ...(commitmentEndDate ? { commitmentEndDate } : {}),
    },
    create: {
      subscriberId: userId,
      coachId: coachId ?? null,
      plan: plan ?? "ESSENTIELLE",
      stripeSubscriptionId: candidate.id,
      status: candidate.status,
      currentPeriodEnd,
      cancelAtPeriodEnd: candidate.cancel_at_period_end,
      ...(commitmentEndDate ? { commitmentEndDate } : {}),
    },
  });
}

async function listNutritionPdfFiles() {
  // Stockage privé, plus l'ancien dossier public tant que la migration n'a pas tourné.
  const names = new Set<string>();

  for (const directory of NUTRITION_EBOOKS_DIRECTORIES) {
    try {
      const files = await readdir(directory, { withFileTypes: true });
      for (const entry of files) {
        if (entry.isFile() && entry.name.toLowerCase().endsWith(".pdf")) names.add(entry.name);
      }
    } catch {
      // dossier absent
    }
  }

  return [...names].sort((left, right) => left.localeCompare(right, "fr"));
}

async function ensureNutritionEbooksSeeded() {
  const fileNames = await listNutritionPdfFiles();

  if (!fileNames.length) {
    return [];
  }

  const metadataByFileName = new Map(
    NUTRITION_EBOOK_METADATA.map((item) => [item.fileName, item]),
  );

  const existing = await prisma.nutritionEbook.findMany({
    select: {
      fileName: true,
    },
  });

  const existingFileNames = new Set(existing.map((item) => item.fileName));
  const missingFileNames = fileNames.filter((fileName) => !existingFileNames.has(fileName));

  if (missingFileNames.length) {
    await prisma.$transaction(
      missingFileNames.map((fileName, index) => {
        const metadata = metadataByFileName.get(fileName);

        return prisma.nutritionEbook.upsert({
          where: {
            fileName,
          },
          update: {},
          create: {
            fileName,
            fileUrl: `${NUTRITION_EBOOKS_PUBLIC_DIR}/${fileName}`,
            title: metadata?.title ?? fileName.replace(/\.pdf$/i, ""),
            description: metadata?.description ?? "Ajoute une description dans le back office admin.",
            eyebrow: metadata?.eyebrow ?? "Nutrition",
            sortOrder: metadata?.order ?? existing.length + index + 1,
            isActive: true,
          },
        });
      }),
    );
  }

  return fileNames;
}

type MarketplaceSort = "popular" | "price-asc" | "price-desc" | "newest";
type MarketplacePrice = "all" | "under-30" | "30-45" | "45-plus";
type MarketplaceCoachRecord = {
  id: string;
  createdAt: Date;
  updatedAt: Date;
  userId: string;
  slug: string;
  approvalStatus: "PENDING" | "APPROVED" | "REJECTED";
  headline: string;
  bio: string;
  photoUrl: string | null;
  monthlyPrice: number;
  discipline: string;
  specialities: string;
  skills: string;
  experienceYears: number;
  coachedClientsCount: number;
  city: string;
  country: string;
  user: {
    firstName: string;
    lastName: string;
  };
  _count: {
    subscriptions: number;
    programs: number;
  };
};

export async function getMarketplaceData(
  search?: string,
  discipline?: string,
  speciality?: string,
  price: MarketplacePrice = "all",
  sort: MarketplaceSort = "popular",
) {
  const user = await getCurrentUser();
  const filters: Array<Record<string, unknown>> = [{ approvalStatus: "APPROVED" }];

  if (discipline) {
    filters.push({
      OR: [
        { category: { slug: discipline } },
        { category: { name: discipline } },
      ],
    });
  }

  if (speciality) {
    filters.push({ specialities: { contains: speciality } });
  }

  if (price === "under-30") {
    filters.push({ monthlyPrice: { lt: 30 } });
  }

  if (price === "30-45") {
    filters.push({ monthlyPrice: { gte: 30, lte: 45 } });
  }

  if (price === "45-plus") {
    filters.push({ monthlyPrice: { gt: 45 } });
  }

  if (search) {
    filters.push({
      OR: [
        { discipline: { contains: search } },
        { specialities: { contains: search } },
        { headline: { contains: search } },
        { city: { contains: search } },
        { user: { firstName: { contains: search } } },
        { user: { lastName: { contains: search } } },
      ],
    });
  }

  const where = filters.length ? { AND: filters } : {};
  const orderBy =
    sort === "price-asc"
      ? [{ monthlyPrice: "asc" as const }, { createdAt: "desc" as const }]
      : sort === "price-desc"
        ? [{ monthlyPrice: "desc" as const }, { createdAt: "desc" as const }]
        : sort === "newest"
          ? [{ createdAt: "desc" as const }]
          : [{ subscriptions: { _count: "desc" as const } }, { createdAt: "desc" as const }];

  const [coachesRaw, categoriesFromDb, allSpecialities] = await Promise.all([
    prisma.coachProfile.findMany({
      where,
      orderBy,
      include: {
        user: true,
        _count: {
          select: {
            subscriptions: true,
            programs: true,
          },
        },
      },
    }),
    prisma.category.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, slug: true },
    }),
    prisma.coachProfile.findMany({
      where: {
        approvalStatus: "APPROVED",
      },
      select: {
        specialities: true,
      },
    }),
  ]);

  const coaches = coachesRaw as MarketplaceCoachRecord[];

  const specialityValues: string[] = allSpecialities
    .flatMap((item: { specialities: string }) => item.specialities.split(","))
    .map((item: string) => item.trim())
    .filter(Boolean);

  const specialities = [...new Set<string>(specialityValues)].sort((left, right) => left.localeCompare(right, "fr"));

  // Only use official admin-created categories as discipline filters
  const uniqueDisciplines: string[] = categoriesFromDb.map((c: { name: string }) => c.name);

  return {
    user,
    disciplines: uniqueDisciplines,
    specialities,
    coaches: coaches.map((coach: (typeof coaches)[number]) => ({
      ...coach,
      displayName: fullName(coach.user.firstName, coach.user.lastName),
    })),
  };
}

export async function getCoachPageData(slug: string) {
  const user = await getCurrentUser();
  if (user) {
    await reconcileSubscriptionFromStripe(user.id);
  }
  const coach = await prisma.coachProfile.findUnique({
    where: { slug },
    include: {
      user: true,
      programs: {
        where: { isPublished: true },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          title: true,
          description: true,
          coverImage: true,
          pdfUrl: true,
          difficulty: true,
          totalDurationMinutes: true,
          _count: {
            select: {
              workoutSessions: true,
            },
          },
        },
      },
      _count: {
        select: {
          subscriptions: true,
        },
      },
    },
  });

  if (!coach || coach.approvalStatus !== "APPROVED") {
    return { user, coach: null, isSubscribed: false };
  }

  const isOwner = user?.coachProfile?.id === coach.id;

  // Find any active subscription for this user (one sub per user)
  const activeSubscription = user
    ? await prisma.subscription.findUnique({
        where: { subscriberId: user.id },
        select: {
          id: true,
          coachId: true,
          plan: true,
          currentPeriodEnd: true,
          cancelAtPeriodEnd: true,
          pendingCoachId: true,
        },
      })
    : null;

  const hasActivePlatformSub = Boolean(
    user?.role === "ADMIN" ||
      isOwner ||
      (activeSubscription && activeSubscription.currentPeriodEnd > new Date() && !activeSubscription.cancelAtPeriodEnd),
  );

  // Legacy: was subscribed to this specific coach
  const isSubscribed = Boolean(
    user?.role === "ADMIN" ||
      isOwner ||
      (activeSubscription &&
        activeSubscription.coachId === coach.id &&
        activeSubscription.currentPeriodEnd > new Date()),
  );

  // Admin and the coach himself open every program directly; subscribers go through the monthly selection.
  const hasFullAccess = Boolean(user?.role === "ADMIN" || isOwner);

  // Current month selections for the user (to show which programs are already selected)
  const { month: currentMonth, year: currentYear } = getSelectionPeriod();
  const monthlySelections = user
    ? await prisma.monthlyProgramSelection.findMany({
        where: { userId: user.id, month: currentMonth, year: currentYear },
        select: { programId: true },
      })
    : [];
  const selectedProgramIds = new Set(monthlySelections.map((s) => s.programId));

  // Plan monthly limit
  const planLimit = activeSubscription
    ? (PLAN_MONTHLY_LIMIT[activeSubscription.plan ?? "ESSENTIELLE"] ?? 1)
    : 0;
  const selectionLimitReached = selectedProgramIds.size >= planLimit;

  // Can the user subscribe to this coach?
  // "elsewhere" only applies if they're already assigned to a DIFFERENT coach —
  // a platform plan with coachId === null hasn't picked a coach yet, so it doesn't count.
  const hasActiveSubElsewhere = Boolean(
    activeSubscription &&
      activeSubscription.coachId !== null &&
      activeSubscription.coachId !== coach.id &&
      activeSubscription.currentPeriodEnd > new Date() &&
      !activeSubscription.cancelAtPeriodEnd,
  );

  // Active platform plan paid for, but no coach picked yet — should get this coach for free/immediately.
  const needsCoachSelection = Boolean(
    activeSubscription &&
      activeSubscription.coachId === null &&
      activeSubscription.currentPeriodEnd > new Date() &&
      !activeSubscription.cancelAtPeriodEnd,
  );

  // Is a switch to this coach already scheduled?
  const switchPendingToThisCoach = Boolean(
    activeSubscription && activeSubscription.pendingCoachId === coach.id,
  );

  // Fetch submission metadata (durationMonths, sessionsPerWeek, level) for each program
  const programIds = coach.programs.map((p) => p.id);
  const submissions = programIds.length
    ? await prisma.programSubmission.findMany({
        where: { linkedProgramId: { in: programIds } },
        select: {
          linkedProgramId: true,
          durationMonths: true,
          sessionsPerWeek: true,
          level: true,
          status: true,
          reviewedAt: true,
          createdAt: true,
        },
      })
    : [];
  const submissionByProgramId = Object.fromEntries(
    programIds.map((programId) => [
      programId,
      pickPublishedSubmission(submissions.filter((s) => s.linkedProgramId === programId)),
    ]),
  );

  return {
    user,
    coach: {
      ...coach,
      programs: coach.programs.map((program) => ({
        ...program,
        pdfUrl: (program as { pdfUrl?: string | null }).pdfUrl ?? null,
        submissionMeta: submissionByProgramId[program.id] ?? null,
      })),
      displayName: fullName(coach.user.firstName, coach.user.lastName),
    },
    isSubscribed,
    hasFullAccess,
    hasActivePlatformSub,
    selectedProgramIds,
    planLimit,
    selectionLimitReached,
    hasActiveSubElsewhere,
    needsCoachSelection,
    switchPendingToThisCoach,
    activeSubscription,
  };
}

type CurrentUser = Awaited<ReturnType<typeof getCurrentUser>>;

/**
 * Droits d'un utilisateur sur un programme, partagés par la page programme et la route
 * qui sert les PDF : null si le programme n'existe pas ou n'est pas visible pour lui.
 */
export async function getProgramAccess(user: CurrentUser, programId: string) {
  const program = await prisma.program.findUnique({
    where: { id: programId },
    select: {
      id: true,
      coachId: true,
      isPublished: true,
      coach: {
        select: {
          id: true,
          slug: true,
          userId: true,
          approvalStatus: true,
        },
      },
    },
  });

  if (!program) {
    return null;
  }

  const isOwner = user?.coachProfile?.id === program.coachId;
  const isAdmin = user?.role === "ADMIN";

  // Un programme dépublié, ou d'un coach non approuvé, n'existe plus pour le public.
  if ((!program.isPublished || program.coach.approvalStatus !== "APPROVED") && !isAdmin && !isOwner) {
    return null;
  }
  const subscription = user
    ? await prisma.subscription.findUnique({
        where: { subscriberId: user.id },
      })
    : null;

  // Check whether the user has ever selected this program.
  // Selected programs remain visible in the library after the month of selection.
  const monthlySelection = user
    ? await prisma.monthlyProgramSelection.findFirst({
        where: {
          userId: user.id,
          programId,
        },
        orderBy: [
          { year: "desc" },
          { month: "desc" },
        ],
      })
    : null;

  // Legacy check: old-style coach subscription (used only for date calculations, not access)
  const hasActiveSub = Boolean(
    subscription &&
      subscription.currentPeriodEnd > new Date(),
  );

  // Access requires an explicit MonthlyProgramSelection — no more blanket coach access
  const canAccess = Boolean(
    user?.role === "ADMIN" ||
      isOwner ||
      monthlySelection !== null,
  );

  // ── Calcul des mois débloqués pour cet abonné ────────────────────────────
  let unlockedMonths: number | null = null;
  let subscriptionStartedAt: Date | null = null;

  if (user?.role === "ADMIN" || isOwner) {
    unlockedMonths = null; // aucune restriction
  } else if (canAccess && subscription?.startedAt) {
    // Mois débloqués depuis le début de l'abonnement. Un abonnement terminé garde les mois
    // débloqués pendant qu'il était payé, sans débloquer la suite.
    subscriptionStartedAt = hasActiveSub ? subscription.startedAt : null;
    const countUntil = hasActiveSub ? new Date() : subscription.currentPeriodEnd;
    unlockedMonths = getUnlockedMonths(subscription.startedAt, countUntil);
  } else if (canAccess) {
    // Sélection sans abonnement connu (abonnement supprimé) → seulement le premier mois
    unlockedMonths = 1;
  } else {
    unlockedMonths = 0; // aucun accès
  }

  return { program, canAccess, unlockedMonths, subscriptionStartedAt };
}

export async function getProgramPageData(programId: string) {
  const user = await getCurrentUser();
  const access = await getProgramAccess(user, programId);

  if (!access) {
    return null;
  }

  const { program, canAccess, unlockedMonths, subscriptionStartedAt } = access;
  const coachSlug = program.coach.slug;

  const fullProgram = await prisma.program.findUnique({
    where: { id: programId },
    include: {
      coach: {
        include: {
          user: true,
        },
      },
      // Le détail des séances n'est chargé que pour ceux qui ont accès au programme.
      workoutSessions: canAccess
        ? {
            orderBy: { order: "asc" },
            include: {
              exerciseBlocks: {
                orderBy: { order: "asc" },
              },
            },
          }
        : { where: { id: { in: [] } }, include: { exerciseBlocks: true } },
      _count: { select: { workoutSessions: true } },
    },
  });

  if (!fullProgram) {
    return null;
  }

  // Fetch monthly PDFs from the published version of the program (a modification creates a copy)
  const submission = pickPublishedSubmission(
    await prisma.programSubmission.findMany({
      where: { linkedProgramId: programId },
      include: { pdfs: { orderBy: { monthNumber: "asc" } } },
    }),
  );

  if (user) {
    await prisma.viewedProgram.upsert({
      where: {
        userId_programId: {
          userId: user.id,
          programId,
        },
      },
      update: {
        lastViewedAt: new Date(),
      },
      create: {
        userId: user.id,
        programId,
      },
    });
  }

  return {
    user,
    canAccess,
    program: {
      ...fullProgram,
      pdfUrl: (fullProgram as { pdfUrl?: string | null }).pdfUrl ?? null,
      coachName: fullName(fullProgram.coach.user.firstName, fullProgram.coach.user.lastName),
      coachSlug,
      monthlyPdfs: submission?.pdfs ?? [],
      unlockedMonths,
      subscriptionStartedAt,
      submissionMeta: submission
        ? {
            durationMonths: submission.durationMonths,
            sessionsPerWeek: submission.sessionsPerWeek,
            avgSessionMinutes: submission.avgSessionMinutes,
            equipment: submission.equipment,
            level: submission.level,
          }
        : null,
    },
  };
}

export async function getUserDashboardData(userId: string) {
  await reconcileSubscriptionFromStripe(userId);

  const { month: currentMonth, year: currentYear } = getSelectionPeriod();

  const [subscriptions, recentPrograms, monthlySelections, currentMonthSelectionCount, user] = await Promise.all([
    prisma.subscription.findMany({
      where: {
        subscriberId: userId,
        currentPeriodEnd: {
          gt: new Date(),
        },
      },
      orderBy: {
        createdAt: "desc",
      },
      include: {
        coach: {
          include: {
            user: true,
            programs: {
              where: { isPublished: true },
              orderBy: { createdAt: "desc" },
              include: {
                _count: { select: { workoutSessions: true } },
              },
            },
          },
        },
        pendingCoach: {
          include: { user: true },
        },
      },
    }),
    prisma.viewedProgram.findMany({
      where: { userId },
      orderBy: { lastViewedAt: "desc" },
      take: 4,
      include: {
        program: {
          include: {
            coach: {
              include: {
                user: true,
              },
            },
          },
        },
      },
    }),
    prisma.monthlyProgramSelection.findMany({
      where: { userId },
      orderBy: [{ year: "desc" }, { month: "desc" }],
      take: 12,
      include: {
        program: {
          include: {
            coach: {
              include: { user: true },
            },
          },
        },
      },
    }),
    prisma.monthlyProgramSelection.count({
      where: { userId, month: currentMonth, year: currentYear },
    }),
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        nutritionEbookChosenAt: true,
        nutritionEbook: {
          select: {
            title: true,
            description: true,
            fileUrl: true,
            coverImageUrl: true,
          },
        },
      },
    }),
  ]);

  const activeSubscription = subscriptions.find((subscription) => subscription.currentPeriodEnd > new Date());
  const activePlanLimit = PLAN_MONTHLY_LIMIT[activeSubscription?.plan ?? "ESSENTIELLE"] ?? 1;

  return {
    subscriptions: subscriptions.map((subscription: (typeof subscriptions)[number]) => ({
      ...subscription,
      coach: subscription.coach ? {
        ...subscription.coach,
        displayName: fullName(subscription.coach.user.firstName, subscription.coach.user.lastName),
      } : null,
      pendingCoach: subscription.pendingCoach
        ? {
            ...subscription.pendingCoach,
            displayName: fullName(
              subscription.pendingCoach.user.firstName,
              subscription.pendingCoach.user.lastName,
            ),
          }
        : null,
    })),
    recentPrograms: recentPrograms.map((item: (typeof recentPrograms)[number]) => ({
      ...item,
      program: {
        ...item.program,
        coachName: fullName(item.program.coach.user.firstName, item.program.coach.user.lastName),
      },
    })),
    monthlySelections: monthlySelections.map((sel: (typeof monthlySelections)[number]) => ({
      ...sel,
      program: {
        ...sel.program,
        coachName: fullName(sel.program.coach.user.firstName, sel.program.coach.user.lastName),
        coachSlug: sel.program.coach.slug,
      },
    })),
    activePlanLimit,
    currentMonthSelectionCount,
    ebook: user?.nutritionEbook
      ? {
          title: user.nutritionEbook.title,
          description: user.nutritionEbook.description,
          fileUrl: user.nutritionEbook.fileUrl,
          coverImageUrl: user.nutritionEbook.coverImageUrl,
          chosenAt: user.nutritionEbookChosenAt,
        }
      : null,
  };
}

export async function getCoachStudioData(userId: string) {
  const coach = await prisma.coachProfile.findUnique({
    where: { userId },
    include: {
      user: true,
      programs: {
        orderBy: { createdAt: "desc" },
        include: {
          workoutSessions: {
            orderBy: { order: "asc" },
            include: {
              exerciseBlocks: {
                orderBy: { order: "asc" },
              },
            },
          },
        },
      },
      programSubmissions: {
        orderBy: { createdAt: "desc" },
        include: {
          pdfs: { orderBy: { monthNumber: "asc" } },
        },
      },
      _count: {
        select: {
          subscriptions: true,
        },
      },
    },
  });

  if (!coach) {
    return null;
  }

  const latestApprovedByProgram = new Map<string, (typeof coach.programSubmissions)[number]>();
  const visibleProgramSubmissions = coach.programSubmissions.filter((submission) => {
    if (submission.status !== "APPROVED" || !submission.linkedProgramId) {
      return true;
    }

    if (latestApprovedByProgram.has(submission.linkedProgramId)) {
      return false;
    }

    latestApprovedByProgram.set(submission.linkedProgramId, submission);
    return true;
  });

  const totalSessions = coach.programs.reduce(
    (sum: number, program: (typeof coach.programs)[number]) => sum + program.workoutSessions.length,
    0,
  );

  return {
    coach: {
      ...coach,
      programSubmissions: visibleProgramSubmissions,
      displayName: fullName(coach.user.firstName, coach.user.lastName),
    },
    metrics: {
      subscribers: coach._count.subscriptions,
      programs: coach.programs.length,
      sessions: totalSessions,
    },
  };
}

export type CoachSalesRow = {
  coachId: string | null;
  slug: string | null;
  displayName: string;
  /** Montants en centimes, réellement encaissés (TTC, après code promo) */
  currentMonth: number;
  previousMonth: number;
  total: number;
  paymentsCount: number;
  activeSubscribers: number;
};

/** Ventes encaissées par coach : mois en cours, mois précédent (heure de Paris) et depuis le début. */
async function getCoachSales(coaches: { id: string; slug: string; displayName: string }[]) {
  const [payments, activeByCoach, lastImport] = await Promise.all([
    prisma.payment.findMany({ select: { coachId: true, coachName: true, amountPaid: true, paidAt: true } }),
    prisma.subscription.groupBy({
      by: ["coachId"],
      where: { coachId: { not: null }, currentPeriodEnd: { gt: new Date() } },
      _count: { _all: true },
    }),
    prisma.payment.findFirst({ orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
  ]);

  const current = getSelectionPeriod();
  const previous = current.month === 1 ? { month: 12, year: current.year - 1 } : { month: current.month - 1, year: current.year };

  const rows = new Map<string, CoachSalesRow>();
  const rowFor = (key: string, init: () => CoachSalesRow) => {
    let row = rows.get(key);
    if (!row) {
      row = init();
      rows.set(key, row);
    }
    return row;
  };
  const emptyRow = (coachId: string | null, slug: string | null, displayName: string): CoachSalesRow => ({
    coachId, slug, displayName, currentMonth: 0, previousMonth: 0, total: 0, paymentsCount: 0, activeSubscribers: 0,
  });

  for (const coach of coaches) {
    rowFor(coach.id, () => emptyRow(coach.id, coach.slug, coach.displayName));
  }

  for (const payment of payments) {
    const row = payment.coachId
      ? rowFor(payment.coachId, () => emptyRow(payment.coachId, null, payment.coachName ?? "Coach supprimé"))
      : payment.coachName
        ? rowFor(`deleted:${payment.coachName}`, () => emptyRow(null, null, `${payment.coachName} (supprimé)`))
        : rowFor("none", () => emptyRow(null, null, "Sans coach choisi"));

    const period = getSelectionPeriod(payment.paidAt);
    row.total += payment.amountPaid;
    row.paymentsCount += 1;
    if (period.month === current.month && period.year === current.year) row.currentMonth += payment.amountPaid;
    if (period.month === previous.month && period.year === previous.year) row.previousMonth += payment.amountPaid;
  }

  for (const group of activeByCoach) {
    const row = group.coachId ? rows.get(group.coachId) : null;
    if (row) row.activeSubscribers = group._count._all;
  }

  const list = [...rows.values()].sort((a, b) => b.total - a.total || b.currentMonth - a.currentMonth || a.displayName.localeCompare(b.displayName, "fr"));

  return {
    rows: list,
    totals: {
      currentMonth: list.reduce((sum, row) => sum + row.currentMonth, 0),
      previousMonth: list.reduce((sum, row) => sum + row.previousMonth, 0),
      total: list.reduce((sum, row) => sum + row.total, 0),
      paymentsCount: list.reduce((sum, row) => sum + row.paymentsCount, 0),
    },
    currentPeriod: current,
    previousPeriod: previous,
    lastRecordedAt: lastImport?.createdAt ?? null,
  };
}

export async function getAdminDashboardData() {
  const availableNutritionFiles = await ensureNutritionEbooksSeeded();

  const [
    totalUsers,
    totalSubscribers,
    totalCoachAccounts,
    approvedCoaches,
    pendingCoachApplications,
    totalAdmins,
    totalPrograms,
    publishedPrograms,
    totalSubscriptions,
    totalSessions,
    users,
    coaches,
    coachOptions,
    coachApplications,
    programs,
    subscriptions,
    programSubmissions,
    categories,
    nutritionEbooks,
    promoCodes,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { role: "USER" } }),
    prisma.user.count({ where: { role: "COACH" } }),
    prisma.coachProfile.count({ where: { approvalStatus: "APPROVED" } }),
    prisma.coachProfile.count({ where: { approvalStatus: "PENDING" } }),
    prisma.user.count({ where: { role: "ADMIN" } }),
    prisma.program.count(),
    prisma.program.count({ where: { isPublished: true } }),
    prisma.subscription.count(),
    prisma.workoutSession.count(),
    prisma.user.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        coachProfile: {
          select: {
            id: true,
            slug: true,
            discipline: true,
            approvalStatus: true,
          },
        },
        _count: {
          select: {
            subscriptions: true,
          },
        },
      },
    }),
    prisma.coachProfile.findMany({
      where: {
        approvalStatus: "APPROVED",
      },
      orderBy: [{ subscriptions: { _count: "desc" } }, { createdAt: "desc" }],
      take: 8,
      include: {
        user: true,
        _count: {
          select: {
            subscriptions: true,
            programs: true,
          },
        },
      },
    }),
    prisma.coachProfile.findMany({
      orderBy: [{ approvalStatus: "asc" }, { createdAt: "desc" }],
      include: {
        user: true,
        category: true,
      },
    }),
    prisma.coachProfile.findMany({
      where: {
        approvalStatus: {
          not: "APPROVED",
        },
      },
      orderBy: [{ approvalStatus: "asc" }, { createdAt: "desc" }],
      take: 12,
      include: {
        user: true,
      },
    }),
    prisma.program.findMany({
      orderBy: { updatedAt: "desc" },
      include: {
        coach: {
          include: {
            user: true,
          },
        },
        _count: {
          select: {
            workoutSessions: true,
          },
        },
      },
    }),
    prisma.subscription.findMany({
      orderBy: { createdAt: "desc" },
      take: 12,
      include: {
        subscriber: true,
        coach: {
          include: {
            user: true,
          },
        },
      },
    }),
    prisma.programSubmission.findMany({
      orderBy: [
        { createdAt: "desc" },
      ],
      include: {
        coach: {
          include: { user: true },
        },
        pdfs: { orderBy: { monthNumber: "asc" } },
      },
    }),
    prisma.category.findMany({
      orderBy: { name: "asc" },
      include: {
        _count: {
          select: { coaches: true },
        },
      },
    }),
    prisma.nutritionEbook.findMany({
      where: {
        fileName: {
          in: availableNutritionFiles,
        },
      },
      orderBy: [
        { sortOrder: "asc" },
        { updatedAt: "desc" },
      ],
      include: {
        _count: {
          select: {
            chosenBy: true,
          },
        },
      },
    }),
    prisma.promoCode.findMany({ orderBy: { createdAt: "desc" } }),
  ]);

  const coachSales = await getCoachSales(
    coachOptions.map((coach: (typeof coachOptions)[number]) => ({
      id: coach.id,
      slug: coach.slug,
      displayName: fullName(coach.user.firstName, coach.user.lastName),
    })),
  );

  return {
    coachSales,
    metrics: {
      totalUsers,
      totalSubscribers,
      totalCoachAccounts,
      approvedCoaches,
      pendingCoachApplications,
      totalAdmins,
      totalPrograms,
      publishedPrograms,
      unpublishedPrograms: totalPrograms - publishedPrograms,
      totalSubscriptions,
      totalSessions,
    },
    users: users.map((user: (typeof users)[number]) => ({
      ...user,
      displayName: fullName(user.firstName, user.lastName),
    })),
    coaches: coaches.map((coach: (typeof coaches)[number]) => ({
      ...coach,
      displayName: fullName(coach.user.firstName, coach.user.lastName),
    })),
    coachOptions: coachOptions.map((coach: (typeof coachOptions)[number]) => ({
      id: coach.id,
      slug: coach.slug,
      approvalStatus: coach.approvalStatus,
      discipline: coach.discipline,
      categoryId: coach.categoryId ?? null,
      categoryName: coach.category?.name ?? null,
      displayName: fullName(coach.user.firstName, coach.user.lastName),
    })),
    coachApplications: coachApplications.map((coach: (typeof coachApplications)[number]) => ({
      ...coach,
      displayName: fullName(coach.user.firstName, coach.user.lastName),
    })),
    programs: programs.map((program: (typeof programs)[number]) => ({
      ...program,
      pdfUrl: (program as { pdfUrl?: string | null }).pdfUrl ?? null,
      coachName: fullName(program.coach.user.firstName, program.coach.user.lastName),
    })),
    subscriptions: subscriptions.map((subscription: (typeof subscriptions)[number]) => ({
      ...subscription,
      subscriberName: fullName(subscription.subscriber.firstName, subscription.subscriber.lastName),
      coachName: subscription.coach ? fullName(subscription.coach.user.firstName, subscription.coach.user.lastName) : "",
    })),
    programSubmissions: programSubmissions.map((sub: (typeof programSubmissions)[number]) => ({
      ...sub,
      coachName: fullName(sub.coach.user.firstName, sub.coach.user.lastName),
      coachSlug: sub.coach.slug,
    })),
    categories: categories.map((cat: (typeof categories)[number]) => ({
      id: cat.id,
      name: cat.name,
      slug: cat.slug,
      createdAt: cat.createdAt,
      coachCount: cat._count.coaches,
    })),
    nutritionEbooks: nutritionEbooks.map((ebook: (typeof nutritionEbooks)[number]) => ({
      id: ebook.id,
      title: ebook.title,
      description: ebook.description,
      eyebrow: ebook.eyebrow,
      sortOrder: ebook.sortOrder,
      fileName: ebook.fileName,
      fileUrl: ebook.fileUrl,
      coverImageUrl: ebook.coverImageUrl,
      isActive: ebook.isActive,
      updatedAt: ebook.updatedAt,
      chosenCount: ebook._count.chosenBy,
    })),
    promoCodes: promoCodes.map((promoCode: (typeof promoCodes)[number]) => ({
      ...promoCode,
      eligiblePlans: JSON.parse(promoCode.eligiblePlans) as string[],
    })),
  };
}

export async function getNutritionEbooks() {
  const availableFileNames = await ensureNutritionEbooksSeeded();

  if (!availableFileNames.length) {
    return [];
  }

  const ebooks = await prisma.nutritionEbook.findMany({
    where: {
      isActive: true,
      fileName: {
        in: availableFileNames,
      },
    },
    orderBy: [
      { sortOrder: "asc" },
      { updatedAt: "desc" },
    ],
    select: {
      id: true,
      fileName: true,
      fileUrl: true,
      title: true,
      description: true,
      coverImageUrl: true,
      eyebrow: true,
      sortOrder: true,
    },
  });

  return ebooks.map((ebook) => ({
    id: ebook.id,
    fileName: ebook.fileName,
    title: ebook.title,
    description: ebook.description,
    coverImageUrl: ebook.coverImageUrl,
    eyebrow: ebook.eyebrow ?? "Nutrition",
    order: ebook.sortOrder,
    href: fileHref(ebook.fileUrl),
  }));
}

export async function getNutritionEbookLibraryData(userId: string) {
  const [ebooks, user, subscription] = await Promise.all([
    getNutritionEbooks(),
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        role: true,
        nutritionEbookId: true,
        nutritionEbookChosenAt: true,
        firstName: true,
        lastName: true,
        nutritionEbook: {
          select: {
            id: true,
            title: true,
            description: true,
            fileUrl: true,
            coverImageUrl: true,
          },
        },
      },
    }),
    prisma.subscription.findUnique({
      where: { subscriberId: userId },
      select: {
        plan: true,
        currentPeriodEnd: true,
      },
    }),
  ]);

  const hasActiveEligibleSubscription = Boolean(
    user?.role === "USER" && subscription && subscription.currentPeriodEnd > new Date(),
  );

  return {
    user: user
      ? {
          ...user,
          displayName: fullName(user.firstName, user.lastName),
        }
      : null,
    ebooks,
    hasActiveEligibleSubscription,
    selectedEbook: user?.nutritionEbookId ?? null,
    selectedEbookTitle: user?.nutritionEbook?.title ?? null,
    selectedEbookUrl: user?.nutritionEbook?.fileUrl ?? null,
    selectedAt: user?.nutritionEbookChosenAt ?? null,
    activePlanName: subscription?.plan ?? null,
  };
}
