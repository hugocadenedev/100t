"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

interface PlanCheckoutButtonProps {
  plan: string;
  children: React.ReactNode;
  className?: string;
  isAuthenticated: boolean;
}

export default function PlanCheckoutButton({
  plan,
  children,
  className,
  isAuthenticated,
}: PlanCheckoutButtonProps) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [promoCode, setPromoCode] = useState("");

  async function handleClick() {
    if (!isAuthenticated) {
      router.push("/inscription?redirectAfter=%2Foffres");
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await fetch("/api/stripe/checkout/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan, promoCode }),
      });

      const data = (await res.json()) as { url?: string; error?: string };

      if (!res.ok || !data.url) {
        setError(data.error ?? "Une erreur est survenue.");
        return;
      }

      window.location.href = data.url;
    } catch {
      setError("Impossible de contacter le serveur.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-2">
      <label className="block text-xs font-semibold uppercase tracking-[0.12em] text-black/55">
        Code promo
        <input
          value={promoCode}
          onChange={(event) => setPromoCode(event.target.value.toUpperCase())}
          placeholder="Facultatif"
          maxLength={40}
          className="mt-1.5 w-full rounded-[10px] border border-black/15 bg-white px-3 py-2 text-sm font-semibold uppercase text-black outline-none focus:border-black/45"
        />
      </label>
      <button
        onClick={handleClick}
        disabled={loading}
        className={className}
      >
        {loading ? "Redirection…" : children}
      </button>
      {error && <p className="mt-2 text-sm font-medium text-red-700">{error}</p>}
    </div>
  );
}
