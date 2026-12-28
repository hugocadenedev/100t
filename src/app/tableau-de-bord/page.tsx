import { redirect } from "next/navigation";

import { getCurrentUser } from "@/lib/auth";
import { getUserDashboardData } from "@/lib/data";
import { UserDashboardClient } from "@/components/user-dashboard-client";
import { fullName } from "@/lib/utils";
import type { DifficultyValue } from "@/lib/domain";

export default async function TableauDeBordPage() {
  const user = await getCurrentUser();

  if (!user) {
    redirect("/connexion");
  }

  if (user.role === "ADMIN") {
    redirect("/admin");
  }

  if (user.role === "COACH") {
    redirect("/coach-studio");
  }

  const data = await getUserDashboardData(user.id);

  const availablePrograms = data.subscriptions.flatMap(
    (subscription: (typeof data.subscriptions)[number]) => {
      if (!subscription.coach) return [];
      return (subscription.coach.programs ?? []).map(
        (program: { id: string; title: string; description: string; difficulty: string; totalDurationMinutes: number }) => ({
          id: program.id,
          title: program.title,
          description: program.description,
          difficulty: program.difficulty as DifficultyValue,
          totalDurationMinutes: program.totalDurationMinutes,
          coachName: subscription.coach!.displayName,
          coachSlug: subscription.coach!.slug ?? "",
        }),
      );
    },
  );

  // Ne transmettre au navigateur que ce que le tableau de bord affiche :
  // jamais l'email, le téléphone, l'adresse ou les notes internes des coachs.
  const clientData = {
    subscriptions: data.subscriptions.map((subscription) => ({
      id: subscription.id,
      cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
      currentPeriodEnd: subscription.currentPeriodEnd,
      commitmentEndDate: subscription.commitmentEndDate,
      plan: subscription.plan,
      coach: subscription.coach
        ? {
            displayName: subscription.coach.displayName,
            slug: subscription.coach.slug,
            headline: subscription.coach.headline,
            discipline: subscription.coach.discipline,
            programs: subscription.coach.programs.map((program) => ({
              id: program.id,
              title: program.title,
              description: program.description,
              difficulty: program.difficulty as DifficultyValue,
              totalDurationMinutes: program.totalDurationMinutes,
              coverImage: program.coverImage,
              _count: program._count,
            })),
          }
        : null,
      pendingCoach: subscription.pendingCoach
        ? {
            displayName: subscription.pendingCoach.displayName,
            slug: subscription.pendingCoach.slug,
            discipline: subscription.pendingCoach.discipline,
          }
        : null,
    })),
    recentPrograms: data.recentPrograms.map((view) => ({
      id: view.id,
      lastViewedAt: view.lastViewedAt,
      program: {
        id: view.program.id,
        title: view.program.title,
        coachName: view.program.coachName,
      },
    })),
    monthlySelections: data.monthlySelections.map((selection) => ({
      month: selection.month,
      year: selection.year,
      program: {
        id: selection.program.id,
        title: selection.program.title,
        description: selection.program.description,
        coachName: selection.program.coachName,
        coachSlug: selection.program.coachSlug,
      },
    })),
    activePlanLimit: data.activePlanLimit,
    currentMonthSelectionCount: data.currentMonthSelectionCount,
    ebook: data.ebook,
  };

  return (
    <UserDashboardClient
      data={clientData}
      availablePrograms={availablePrograms}
      displayName={fullName(user.firstName, user.lastName)}
    />
  );
}
