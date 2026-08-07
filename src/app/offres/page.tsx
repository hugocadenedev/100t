import type { Metadata } from "next";

import PlanCheckoutButton from "@/components/plan-checkout-button";
import { getCurrentUser } from "@/lib/auth";

export const metadata: Metadata = {
  title: "100T | Offres",
  description: "Découvrez les formules 100T : ONE et PLUS.",
};

type Offer = {
  name: string;
  planKey: string;
  eyebrow?: string;
  price: string;
  cadence: string;
  commitment: string;
  features: string[];
  highlight?: string;
  note: string;
  accent?: boolean;
  extra?: string;
};

const offers: Offer[] = [
  {
    name: "ONE",
    planKey: "ESSENTIELLE_ANNUELLE",
    price: "19,90 €",
    cadence: "/ mois",
    commitment: "engagement 12 mois",
    features: [
      "1 coach pendant toute la durée de l'abonnement",
      "1 programme actif à la fois",
      "1 ebook nutritionnel offert",
      "Accès à la plateforme 100T",
      "Formule pensée pour un accompagnement stable sur l'année",
    ],
    eyebrow: "Recommandée",
    note: "La formule engagée pour rester avec le même coach sur la durée.",
    accent: true,
    extra: "Soit 238,80 € sur l'année.",
  },
  {
    name: "PLUS",
    planKey: "ESSENTIELLE",
    price: "29,90 €",
    cadence: "/ mois",
    commitment: "sans engagement",
    features: [
      "Possibilité de changer de coach chaque mois",
      "1 programme par mois",
      "1 ebook nutritionnel offert",
      "Résiliation possible à la fin de chaque période",
      "Recommandée pour les programmes de plusieurs mois",
    ],
    note: "La formule flexible pour changer de coach et suivre un programme sur plusieurs mois.",
  },
];

function PhonePreview({ accent = false, index }: { accent?: boolean; index: number }) {
  return (
    <div className="relative mx-auto flex h-[220px] w-[116px] rounded-[28px] border border-white/10 bg-black p-2 shadow-[0_18px_50px_rgba(0,0,0,0.45)]">
      <div className="absolute left-1/2 top-2 h-1.5 w-14 -translate-x-1/2 rounded-full bg-white/10" />
      <div className="flex w-full flex-col gap-2 overflow-hidden rounded-[20px] bg-[linear-gradient(180deg,rgba(255,255,255,0.08),rgba(255,255,255,0.02))] p-2 pt-5">
        {[0, 1, 2].map((item) => (
          <div
            key={item}
            className={`flex-1 rounded-[16px] p-2 ${accent && item === 1 ? "bg-[linear-gradient(135deg,rgba(207,253,90,0.95),rgba(207,253,90,0.55))] text-black" : "bg-[linear-gradient(135deg,rgba(255,255,255,0.16),rgba(255,255,255,0.04))] text-white"}`}
          >
            <div className="flex items-start justify-between">
              <span className={`rounded-full px-1.5 py-0.5 text-[8px] font-black ${accent && item === 1 ? "bg-black/15" : "bg-[var(--accent)] text-black"}`}>
                {index + item + 1}
              </span>
              <span className="h-2 w-8 rounded-full bg-black/10" />
            </div>
            <div className={`mt-2 h-8 rounded-[10px] ${accent && item === 1 ? "bg-black/15" : "bg-black/25"}`} />
            <div className="mt-2 flex gap-1">
              <span className={`h-3 flex-1 rounded-full ${accent && item === 1 ? "bg-black/15" : "bg-white/10"}`} />
              <span className={`h-3 w-7 rounded-full ${accent && item === 1 ? "bg-black/15" : "bg-white/10"}`} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default async function OffresPage() {
  const user = await getCurrentUser();
  const isAuthenticated = Boolean(user);
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-8 sm:px-6 lg:px-8">
      <section className="light-shell overflow-hidden p-5 md:p-8">
        <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr] lg:items-end">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.28em] text-[#6b7f20]">Formules 100T</p>
            <h1 className="mt-4 max-w-4xl text-3xl font-black uppercase tracking-tighter text-[#101010] md:text-5xl">
              Deux offres claires pour choisir entre engagement et flexibilité.
            </h1>
            <p className="mt-4 max-w-2xl text-sm leading-6 text-black/64 md:text-base">
              ONE est conçu pour un suivi stable avec le même coach pendant 12 mois. PLUS laisse la liberté de changer de coach chaque mois et convient mieux aux programmes longs.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="light-panel p-4">
              <div className="font-mono text-2xl font-black text-[#101010]">2</div>
              <div className="mt-2 text-[10px] font-bold uppercase tracking-[0.18em] text-black/42">Formules</div>
            </div>
            <div className="light-panel p-4">
              <div className="font-mono text-2xl font-black text-[#101010]">19,90 €</div>
              <div className="mt-2 text-[10px] font-bold uppercase tracking-[0.18em] text-black/42">À partir de</div>
            </div>

          </div>
        </div>
      </section>

      <section className="grid gap-4">
        {offers.map((offer, index) => (
          <article
            key={offer.name}
            className={`grid gap-5 overflow-hidden rounded-[24px] border p-5 lg:grid-cols-[150px_1fr] lg:items-center lg:p-6 ${offer.accent ? "light-shell" : "light-panel"}`}
          >
            <div className="flex justify-center lg:justify-start">
              <PhonePreview accent={offer.accent} index={index * 2} />
            </div>
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-3">
                <span className={`${offer.accent ? "rounded-full bg-black text-[var(--accent)]" : "light-chip"} px-3 py-1.5 text-xs font-black uppercase tracking-[0.12em]`}>
                  {offer.name}
                </span>
                {offer.eyebrow ? (
                  <span className="rounded-full bg-black/8 px-3 py-1 text-[10px] font-black uppercase tracking-[0.18em] text-black/72">
                    {offer.eyebrow}
                  </span>
                ) : null}
              </div>

              <div className="text-black">
                <p className="text-2xl font-black text-[#101010] md:text-3xl">
                  {offer.price} <span className="text-black/88">{offer.cadence}</span>
                  <span className="ml-2 text-base font-semibold text-black/56">{offer.commitment}</span>
                </p>
              </div>

              <div className="grid gap-2.5 md:grid-cols-2">
                {offer.features.map((feature) => (
                  <div key={feature} className="flex items-center gap-3 border-b border-black/8 px-1 py-2.5 text-sm text-black/78 md:border-0 md:px-0">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[10px] font-black text-black">
                      +
                    </span>
                    <span>{feature}</span>
                  </div>
                ))}
              </div>

              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div className="space-y-2">
                  <p className="text-xl font-black text-[#101010]">{offer.note}</p>
                  {offer.extra ? <p className="text-sm font-semibold text-black/70 md:text-base">{offer.extra}</p> : null}
                </div>
                <PlanCheckoutButton
                  plan={offer.planKey}
                  isAuthenticated={isAuthenticated}
                  className={`${offer.accent ? "app-button-accent hover:opacity-90" : "rounded-full border border-black bg-black text-white hover:bg-black/90"} inline-flex items-center justify-center px-5 py-2.5 text-xs font-black uppercase tracking-[0.16em] transition`}
                >
                  Choisir cette formule
                </PlanCheckoutButton>
              </div>
            </div>
          </article>
        ))}
      </section>

      <section className="grid gap-5 lg:grid-cols-[0.85fr_1.15fr]">
        <div className="light-panel p-5">
          <p className="font-mono text-xs uppercase tracking-[0.24em] text-[#6b7f20]">Lecture rapide</p>
          <h2 className="mt-3 text-2xl font-black uppercase tracking-tighter text-[#101010]">Quelle formule choisir ?</h2>
          <p className="mt-3 text-sm text-black/64 md:text-base">
            ONE convient si tu veux rester engagé avec le même coach sur 12 mois. PLUS est la formule à choisir si tu veux garder la possibilité de changer de coach chaque mois ou suivre un programme sur plusieurs mois sans engagement annuel.
          </p>
        </div>

        <div className="light-panel overflow-hidden p-2">
          <div className="grid gap-px overflow-hidden rounded-[20px] bg-black/6 md:grid-cols-2">
            <div className="bg-white p-5">
              <p className="text-[10px] font-black uppercase tracking-[0.2em] text-black/42">PLUS</p>
              <p className="mt-3 text-xl font-black text-[#101010]">29,90 €</p>
              <p className="mt-2 text-sm text-black/60">Sans engagement, changement de coach possible.</p>
            </div>
            <div className="bg-[rgba(207,253,90,0.22)] p-5">
              <p className="text-[10px] font-black uppercase tracking-[0.2em] text-[#5f7318]">ONE</p>
              <p className="mt-3 text-xl font-black text-[#101010]">19,90 €</p>
              <p className="mt-2 text-sm text-black/70">19,90 €/mois avec engagement 12 mois.</p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}