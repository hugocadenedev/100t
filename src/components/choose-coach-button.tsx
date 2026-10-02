"use client";

import { useState, useTransition } from "react";

import { subscribeToCoachAction } from "@/lib/actions";

export default function ChooseCoachButton({
  coachId,
  className,
}: {
  coachId: string;
  className?: string;
}) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  function handleClick() {
    setError(null);
    setSuccess(null);
    startTransition(async () => {
      const result = await subscribeToCoachAction(coachId);
      if (result.status === "error") {
        setError(result.message ?? "Erreur inconnue.");
      } else {
        setSuccess(result.message ?? "Coach sélectionné.");
      }
    });
  }

  return (
    <div>
      <button type="button" onClick={handleClick} disabled={isPending} className={className}>
        {isPending ? "Sélection…" : "Choisir ce coach"}
      </button>
      {error && <p className="mt-2 text-sm font-medium text-red-600">{error}</p>}
      {success && <p className="mt-2 text-sm font-medium text-emerald-600">{success}</p>}
    </div>
  );
}
