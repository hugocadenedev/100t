import type { Metadata } from "next";
import Link from "next/link";

import { ContactForm } from "@/components/contact-form";

export const metadata: Metadata = {
  title: "100T | Contact",
  description: "Contacte l'équipe 100T pour une question, un besoin d'accompagnement ou une demande de partenariat.",
};

const contactReasons = [
  {
    title: "Trouver le bon coach",
    description: "Tu hésites entre plusieurs profils ou tu veux être orienté vers le bon accompagnement.",
  },
  {
    title: "Question abonnement",
    description: "Besoin d'aide avant de choisir ONE ou PLUS, ou question sur l'accès à la plateforme.",
  },
  {
    title: "Projet pro",
    description: "Partenariat, intervention, entreprise, média ou collaboration avec l'équipe 100T.",
  },
];

export default function ContactPage() {
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-8 sm:px-6 lg:px-8">
      <section className="light-shell overflow-hidden p-5 md:p-8">
        <div className="grid gap-6 lg:grid-cols-[1.05fr_0.95fr] lg:items-end">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.28em] text-[#6b7f20]">Contact 100T</p>
            <h1 className="mt-4 max-w-4xl text-3xl font-black uppercase tracking-tighter text-[#101010] md:text-5xl">
              Une page claire pour poser la bonne question, sans détour.
            </h1>
            <p className="mt-4 max-w-2xl text-sm leading-6 text-black/64 md:text-base">
              Que tu cherches un coach, une réponse sur les formules ou un échange pro, utilise ce formulaire. Le message est transmis à l&apos;équipe 100T avec les infos essentielles pour traiter la demande rapidement.
            </p>
            <div className="mt-6 flex flex-wrap gap-2.5">
              <span className="light-chip text-xs font-bold uppercase tracking-[0.14em]">Coaching</span>
              <span className="light-chip text-xs font-bold uppercase tracking-[0.14em]">Abonnements</span>
              <span className="light-chip text-xs font-bold uppercase tracking-[0.14em]">Partenariats</span>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="light-panel p-4">
              <div className="font-mono text-2xl font-black text-[#101010]">3</div>
              <div className="mt-2 text-[10px] font-bold uppercase tracking-[0.18em] text-black/42">Cas fréquents</div>
            </div>
            <div className="light-panel p-4">
              <div className="font-mono text-2xl font-black text-[#101010]">100T</div>
              <div className="mt-2 text-[10px] font-bold uppercase tracking-[0.18em] text-black/42">Réponse cadrée</div>
            </div>
            <div className="light-panel p-4">
              <div className="font-mono text-2xl font-black text-[#101010]">FR</div>
              <div className="mt-2 text-[10px] font-bold uppercase tracking-[0.18em] text-black/42">Support en français</div>
            </div>
          </div>
        </div>
      </section>

      <section className="grid gap-5 lg:grid-cols-[0.9fr_1.1fr]">
        <div className="space-y-5">
          <div className="light-panel p-5 md:p-6">
            <p className="font-mono text-xs uppercase tracking-[0.24em] text-[#6b7f20]">Quand utiliser ce formulaire</p>
            <div className="mt-4 space-y-3">
              {contactReasons.map((reason, index) => (
                <div key={reason.title} className="rounded-[20px] border border-black/8 bg-[#f3f1e8] p-4">
                  <div className="flex items-start gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[11px] font-black text-black">
                      0{index + 1}
                    </span>
                    <div>
                      <p className="text-sm font-black uppercase tracking-[0.08em] text-[#101010]">{reason.title}</p>
                      <p className="mt-1 text-sm leading-6 text-black/62">{reason.description}</p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="dark-inset p-5 md:p-6">
            <p className="font-mono text-xs uppercase tracking-[0.24em] text-[var(--accent)]">Accès rapide</p>
            <h2 className="mt-3 text-2xl font-black uppercase tracking-tighter text-white">
              Besoin de voir l&apos;offre ou les coachs avant d&apos;écrire ?
            </h2>
            <div className="mt-5 flex flex-wrap gap-3">
              <Link href="/coachs" className="app-button-accent px-5 py-2.5 text-xs font-black uppercase tracking-[0.14em]">
                Voir les coachs
              </Link>
              <Link href="/offres" className="app-button-ghost px-5 py-2.5 text-xs font-black uppercase tracking-[0.14em] text-white transition hover:border-[var(--accent)] hover:text-[var(--accent)]">
                Voir les offres
              </Link>
            </div>
          </div>
        </div>

        <div className="app-panel-strong p-5 md:p-6">
          <p className="font-mono text-xs uppercase tracking-[0.24em] text-[var(--accent)]">Formulaire</p>
          <h2 className="mt-3 text-2xl font-black uppercase tracking-tighter text-white md:text-3xl">
            Décris ton besoin.
          </h2>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-400">
            Laisse un message précis et direct. On récupère ton nom, ton email, le sujet et le contexte pour traiter ta demande proprement.
          </p>
          <div className="mt-6 rounded-[24px] border border-white/6 bg-white/[0.02] p-4 md:p-5">
            <ContactForm />
          </div>
        </div>
      </section>
    </div>
  );
}
