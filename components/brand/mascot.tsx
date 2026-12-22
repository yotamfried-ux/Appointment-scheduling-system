import { cn } from "@/lib/utils";

/** Tori's little calendar. Decorative; the words beside it carry the meaning. */
export function Mascot({ className, mood = "smile" }: { className?: string; mood?: "smile" | "wow" | "wink" }) {
  return (
    <svg viewBox="0 0 120 120" aria-hidden="true" className={cn("size-24", className)} fill="none">
      <ellipse cx="60" cy="112" rx="30" ry="4" fill="#000" opacity=".18" />
      <path d="M47 98v10M73 98v10" stroke="#ffc76b" strokeWidth="6" strokeLinecap="round" />
      <path d="M24 66c-8 2-12 8-12 14" stroke="#ffc76b" strokeWidth="6" strokeLinecap="round" />
      <g className="origin-[96px_62px] motion-safe:animate-[tori-wave_1.4s_ease-in-out_infinite]"><path d="M96 62c9-3 13-11 13-20" stroke="#ffc76b" strokeWidth="6" strokeLinecap="round" /></g>
      <rect x="22" y="24" width="76" height="76" rx="18" fill="#fff" />
      <path d="M22 46V42a18 18 0 0 1 18-18h40a18 18 0 0 1 18 18v4z" fill="#0a6b5e" />
      <rect x="40" y="15" width="7" height="18" rx="3.5" fill="#ffc76b" />
      <rect x="73" y="15" width="7" height="18" rx="3.5" fill="#ffc76b" />
      <circle cx="46" cy="65" r="4.5" fill="#11181a" />
      {mood === "wink" ? <path d="M69 65h10" stroke="#11181a" strokeWidth="4" strokeLinecap="round" /> : <circle cx="74" cy="65" r="4.5" fill="#11181a" />}
      {mood === "wow" ? <ellipse cx="60" cy="80" rx="5" ry="6" fill="#11181a" /> : <path d="M50 77c4 7 16 7 20 0" stroke="#11181a" strokeWidth="4" strokeLinecap="round" />}
      <circle cx="37" cy="75" r="5" fill="#ffc76b" opacity=".6" />
      <circle cx="83" cy="75" r="5" fill="#ffc76b" opacity=".6" />
    </svg>
  );
}
