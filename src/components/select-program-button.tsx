"use client";

import { useState, useTransition } from "react";

import { selectMonthlyProgramAction } from "@/lib/actions";

interface SelectProgramButtonProps {
  programId: string;
  className?: string;
  confirmMessage?: string;
}

export default function SelectProgramButton({ programId, className, confirmMessage }: SelectProgramButtonProps) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function handleSelect() {
    if (confirmMessage && !window.confirm(confirmMessage)) {
      return;
    }

    setError(null);
    const now = new Date();
    startTransition(async () => {
      const result = await selectMonthlyProgramAction(programId, now.getMonth() + 1, now.getFullYear());
      if (result.status === "error") {
        setError(result.message ?? "La sélection a échoué. Réessaie.");
      }
    });
  }

  return (
    <div>
      <button
        type="button"
        onClick={handleSelect}
        disabled={isPending}
        className={className}
      >
        {isPending ? "Sélection…" : "Sélectionner ce mois"}
      </button>
      {error && <p className="mt-2 text-xs font-medium text-red-400">{error}</p>}
    </div>
  );
}
