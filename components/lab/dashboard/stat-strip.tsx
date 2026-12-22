import { cn } from "@/lib/utils";

export interface Stat {
  label: string;
  value: string;
  hint: string;
  tone?: "default" | "attention";
}

/** Metrics as typography, not boxes: big number, quiet label, hairline separators. */
export function StatStrip({ stats }: { stats: Stat[] }) {
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border shadow-card lg:grid-cols-4">
      {stats.map((s) => (
        <div key={s.label} className="bg-card p-4 sm:p-5">
          <dt className="text-sm text-muted-foreground">{s.label}</dt>
          <dd className="mt-1">
            <span className={cn("text-[2rem] leading-none font-bold tracking-tight tabular-nums", s.tone === "attention" && "marker px-1")}>{s.value}</span>
            <span className="mt-1.5 block text-xs text-muted-foreground">{s.hint}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}
