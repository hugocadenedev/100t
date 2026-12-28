import "server-only";

import type Stripe from "stripe";

import { prisma } from "@/lib/prisma";
import { stripe } from "@/lib/stripe";

/**
 * Ventes par coach.
 *
 * Chaque facture Stripe payée devient une ligne Payment. Elle revient au coach que l'abonné suit
 * pendant la période payée :
 * - au renouvellement, un changement de coach programmé est appliqué avant l'enregistrement,
 *   donc la nouvelle période revient au nouveau coach ;
 * - si l'abonné paie avant d'avoir choisi son coach, le paiement en cours lui est attribué
 *   au moment du choix (voir attributeOpenPaymentsToCoach).
 */

function subscriptionIdOf(invoice: Stripe.Invoice) {
  const ref = invoice.parent?.subscription_details?.subscription;
  return typeof ref === "string" ? ref : ref?.id ?? null;
}

function periodOf(invoice: Stripe.Invoice) {
  // invoice.period_* décrit la période précédente pour un abonnement : la période payée est sur les lignes.
  const lines = invoice.lines?.data ?? [];
  if (!lines.length) return { periodStart: null, periodEnd: null };
  const start = Math.min(...lines.map((line) => line.period.start));
  const end = Math.max(...lines.map((line) => line.period.end));
  return { periodStart: new Date(start * 1000), periodEnd: new Date(end * 1000) };
}

async function resolveSubscriber(invoice: Stripe.Invoice, stripeSubscriptionId: string | null) {
  if (stripeSubscriptionId) {
    const subscription = await prisma.subscription.findFirst({
      where: { stripeSubscriptionId },
      select: { subscriberId: true, coachId: true, plan: true },
    });
    if (subscription) return subscription;
  }

  const customerId = typeof invoice.customer === "string" ? invoice.customer : invoice.customer?.id;
  const metadataUserId = invoice.parent?.subscription_details?.metadata?.userId;

  const user = customerId
    ? await prisma.user.findFirst({ where: { stripeCustomerId: customerId }, select: { id: true } })
    : null;
  const userId = user?.id ?? metadataUserId ?? null;
  if (!userId) return null;

  const subscription = await prisma.subscription.findUnique({
    where: { subscriberId: userId },
    select: { subscriberId: true, coachId: true, plan: true },
  });
  return subscription ?? { subscriberId: userId, coachId: null, plan: invoice.parent?.subscription_details?.metadata?.plan ?? null };
}

/** Enregistre une facture payée. Sans effet si elle l'est déjà (même facture reçue deux fois). */
export async function recordInvoicePayment(invoice: Stripe.Invoice, source: "webhook" | "import" = "webhook") {
  if (!invoice.id || invoice.status !== "paid") return null;

  const existing = await prisma.payment.findUnique({ where: { stripeInvoiceId: invoice.id }, select: { id: true } });
  if (existing) return null;

  const stripeSubscriptionId = subscriptionIdOf(invoice);
  const subscriber = await resolveSubscriber(invoice, stripeSubscriptionId);
  const userExists = subscriber
    ? await prisma.user.findUnique({ where: { id: subscriber.subscriberId }, select: { id: true } })
    : null;

  const coach = subscriber?.coachId
    ? await prisma.coachProfile.findUnique({ where: { id: subscriber.coachId }, select: { id: true, user: { select: { firstName: true, lastName: true } } } })
    : null;

  const paidAtSeconds = invoice.status_transitions?.paid_at ?? invoice.created;

  return prisma.payment.upsert({
    where: { stripeInvoiceId: invoice.id },
    update: {},
    create: {
      stripeInvoiceId: invoice.id,
      stripeSubscriptionId,
      userId: userExists?.id ?? null,
      coachId: coach?.id ?? null,
      coachName: coach ? [coach.user.firstName, coach.user.lastName].filter(Boolean).join(" ") || null : null,
      plan: subscriber?.plan ?? null,
      amountPaid: invoice.amount_paid,
      currency: invoice.currency,
      ...periodOf(invoice),
      paidAt: new Date(paidAtSeconds * 1000),
      source,
    },
  });
}

/**
 * L'abonné vient de choisir son coach : le paiement de la période en cours, encore sans coach,
 * lui revient. Les périodes passées restent comme elles étaient.
 */
export async function attributeOpenPaymentsToCoach(subscriberId: string, coachId: string) {
  const coach = await prisma.coachProfile.findUnique({
    where: { id: coachId },
    select: { user: { select: { firstName: true, lastName: true } } },
  });
  if (!coach) return;

  await prisma.payment.updateMany({
    where: {
      userId: subscriberId,
      coachId: null,
      OR: [{ periodEnd: null }, { periodEnd: { gt: new Date() } }],
    },
    data: {
      coachId,
      coachName: [coach.user.firstName, coach.user.lastName].filter(Boolean).join(" ") || null,
    },
  });
}

/**
 * Importe depuis Stripe toutes les factures payées absentes de la base : historique d'avant
 * la mise en place des statistiques, ou webhook manqué. Une facture importée revient au coach
 * actuel de l'abonné (Stripe ne garde pas le coach suivi à l'époque).
 */
export async function importStripePayments() {
  let imported = 0;
  let scanned = 0;

  for await (const invoice of stripe.invoices.list({ status: "paid", limit: 100 })) {
    scanned += 1;
    const created = await recordInvoicePayment(invoice, "import");
    if (created) imported += 1;
  }

  return { imported, scanned };
}
