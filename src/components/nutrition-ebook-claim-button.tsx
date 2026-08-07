"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";

import { claimNutritionEbookAction } from "@/lib/actions";
import { initialActionState } from "@/lib/validations";

function SubmitButton({ locked }: { locked: boolean }) {
  const { pending } = useFormStatus();

  return (
    <button
      type="submit"
      disabled={pending || locked}
      className="inline-flex w-full items-center justify-center rounded-full bg-[#101010] px-5 py-3 text-xs font-black uppercase tracking-[0.14em] text-white transition hover:bg-black/84 disabled:cursor-not-allowed disabled:opacity-45"
    >
      {pending ? "Préparation du téléchargement..." : locked ? "Choix déjà verrouillé" : "Confirmer et télécharger"}
    </button>
  );
}

export function NutritionEbookClaimButton({
  ebookId,
  locked,
}: {
  ebookId: string;
  locked: boolean;
}) {
  const [state, action] = useActionState(claimNutritionEbookAction.bind(null, ebookId), initialActionState);

  return (
    <form
      action={action}
      onSubmit={(event) => {
        if (locked) {
          event.preventDefault();
          return;
        }

        const confirmed = window.confirm(
          "Attention, une fois votre ebook téléchargé, vous ne pourrez plus en changer. Assurez-vous de choisir celui qui correspond à votre objectif.",
        );

        if (!confirmed) {
          event.preventDefault();
        }
      }}
      className="space-y-3"
    >
      {state.status === "error" && state.message ? (
        <div className="rounded-[14px] border border-rose-400/20 bg-rose-400/8 px-4 py-3 text-sm text-rose-100">
          {state.message}
        </div>
      ) : null}
      <SubmitButton locked={locked} />
    </form>
  );
}