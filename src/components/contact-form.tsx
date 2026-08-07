"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";

import { submitContactMessageAction } from "@/lib/actions";
import { initialActionState } from "@/lib/validations";

function SubmitButton() {
  const { pending } = useFormStatus();

  return (
    <button
      type="submit"
      className="app-button-accent inline-flex w-full items-center justify-center px-5 py-3 text-xs font-black uppercase tracking-[0.16em] transition hover:opacity-90 disabled:opacity-50"
      disabled={pending}
    >
      {pending ? "Envoi en cours..." : "Envoyer le message"}
    </button>
  );
}

export function ContactForm() {
  const [state, formAction] = useActionState(submitContactMessageAction, initialActionState);

  return (
    <form action={formAction} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <input name="firstName" placeholder="Prénom" className="field" required />
        <input name="lastName" placeholder="Nom" className="field" required />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <input name="email" type="email" placeholder="Adresse email" className="field" required />
        <input name="phone" type="tel" placeholder="Téléphone (optionnel)" className="field" />
      </div>
      <input name="subject" placeholder="Sujet" className="field" required />
      <textarea
        name="message"
        placeholder="Explique ta demande, ton besoin ou le coach que tu recherches..."
        className="field min-h-40 resize-y"
        required
      />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs leading-5 text-slate-400">
          Réponse humaine, sans bot. Plus ta demande est précise, plus la réponse sera utile.
        </p>
        <div className="w-full sm:w-auto sm:min-w-[230px]">
          <SubmitButton />
        </div>
      </div>
      {state.message ? (
        <div
          className={`rounded-[18px] border px-4 py-3 text-sm ${
            state.status === "success"
              ? "border-emerald-400/25 bg-emerald-400/10 text-emerald-100"
              : "border-rose-400/25 bg-rose-400/10 text-rose-100"
          }`}
        >
          {state.message}
        </div>
      ) : null}
    </form>
  );
}
