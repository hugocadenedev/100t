import Link from "next/link";
import { redirect } from "next/navigation";

import { getCurrentUser } from "@/lib/auth";
import { getNutritionEbookLibraryData } from "@/lib/data";
import { formatDate } from "@/lib/utils";
import { NutritionEbookClaimButton } from "@/components/nutrition-ebook-claim-button";

export default async function EbooksNutritionPage() {
  const user = await getCurrentUser();

  if (!user) {
    redirect("/connexion?redirectAfter=%2Febooks-nutrition");
  }

  if (user.role !== "USER") {
    redirect("/");
  }

  const data = await getNutritionEbookLibraryData(user.id);
  const hasLockedChoice = Boolean(data.selectedEbook);

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-8 sm:px-6 lg:px-8">
      <section className="light-shell overflow-hidden p-5 md:p-8">
        <p className="font-mono text-xs uppercase tracking-[0.28em] text-[#6b7f20]">Nutrition</p>
        <h1 className="mt-4 max-w-4xl text-3xl font-black uppercase tracking-tighter text-[#101010] md:text-5xl">
          Choisis ton ebook nutritionnel.
        </h1>
        <p className="mt-4 max-w-3xl text-sm leading-6 text-black/66 md:text-base">
          Chaque abonné ONE ou PLUS peut télécharger un seul ebook nutritionnel. Une fois le premier téléchargement validé, le choix est définitivement verrouillé.
        </p>
      </section>

      {!data.hasActiveEligibleSubscription ? (
        <section className="light-panel p-6">
          <h2 className="text-xl font-black uppercase tracking-tight text-[#101010]">Accès réservé aux abonnés</h2>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-black/64">
            Un abonnement actif ONE ou PLUS est nécessaire pour accéder à la bibliothèque nutrition.
          </p>
          <Link
            href="/offres"
            className="mt-4 inline-flex rounded-full bg-[#101010] px-5 py-3 text-xs font-black uppercase tracking-[0.14em] text-white transition hover:bg-black/86"
          >
            Voir les offres
          </Link>
        </section>
      ) : null}

      {data.hasActiveEligibleSubscription && hasLockedChoice ? (
        <section className="light-panel p-6">
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#6b7f20]">Choix verrouillé</p>
          <h2 className="mt-2 text-xl font-black uppercase tracking-tight text-[#101010]">Ton ebook est déjà sélectionné</h2>
          <p className="mt-3 text-sm leading-6 text-black/64">
            {data.selectedEbookTitle ? `${data.selectedEbookTitle} ` : ""}choisi le {data.selectedAt ? formatDate(data.selectedAt) : ""}. Tu peux le retélécharger à tout moment, mais tu ne peux plus en changer.
          </p>
          {data.selectedEbookUrl ? (
            <a
              href={data.selectedEbookUrl}
              className="mt-4 inline-flex rounded-full border border-black/12 bg-white px-5 py-3 text-xs font-black uppercase tracking-[0.14em] text-[#101010] transition hover:border-black/24"
            >
              Retélécharger mon ebook
            </a>
          ) : null}
        </section>
      ) : null}

      {data.ebooks.length === 0 ? (
        <section className="light-panel p-6 text-sm text-black/64">
          Aucun ebook nutritionnel n&apos;est disponible dans la bibliothèque pour le moment.
        </section>
      ) : (
        <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {data.ebooks.map((ebook, index) => {
            const isChosen = data.selectedEbook === ebook.id;
            const locked = hasLockedChoice && !isChosen;

            return (
              <article key={ebook.fileName} className="light-panel flex flex-col gap-4 p-5">
                {ebook.coverImageUrl ? (
                  <img
                    src={ebook.coverImageUrl}
                    alt={ebook.title}
                    className="aspect-[16/9] w-full rounded-[14px] object-cover"
                  />
                ) : null}
                <div className="flex items-center justify-between gap-3">
                  <span className="rounded-full bg-[#101010] px-3 py-1 text-[10px] font-black uppercase tracking-[0.16em] text-white">
                    {ebook.eyebrow ?? `Ebook ${index + 1}`}
                  </span>
                  {isChosen ? (
                    <span className="rounded-full bg-[rgba(207,253,90,0.35)] px-3 py-1 text-[10px] font-black uppercase tracking-[0.16em] text-[#101010]">
                      Ton choix
                    </span>
                  ) : null}
                </div>

                <div>
                  <h2 className="text-xl font-black uppercase tracking-tight text-[#101010]">{ebook.title}</h2>
                  <p className="mt-2 text-sm leading-6 text-black/64">{ebook.description}</p>
                </div>

                <div className="rounded-[16px] border border-black/8 bg-[#f7f6f1] p-4 text-sm leading-6 text-black/72">
                  Attention, une fois votre ebook téléchargé, vous ne pourrez plus en changer. Assurez-vous de choisir celui qui correspond à votre objectif.
                </div>

                <div className="mt-auto space-y-3">
                  {isChosen ? (
                    <a
                      href={ebook.href}
                      className="inline-flex w-full items-center justify-center rounded-full border border-black/12 bg-white px-5 py-3 text-xs font-black uppercase tracking-[0.14em] text-[#101010] transition hover:border-black/24"
                    >
                      Retélécharger mon ebook
                    </a>
                  ) : data.hasActiveEligibleSubscription ? (
                    <NutritionEbookClaimButton ebookId={ebook.id} locked={locked} />
                  ) : null}
                </div>
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
}