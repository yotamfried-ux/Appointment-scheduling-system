import { Check, ClipboardPaste, Minus, Store } from "lucide-react";
import { Explainer } from "@/components/payments/explainer";
import type { ProviderInfo } from "@/modules/payments/catalog";

/** The three fixed parts of a provider explainer (spec §7.3): who it suits and what it really costs, strength against weakness, where the key goes. */
export function ProviderVideo({ p }: { p: ProviderInfo }) {
  if (!p.video) return null;
  const visuals = [
    <div key="who" className="flex items-center justify-center gap-4">
      <span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-white/10"><Store className="size-7" aria-hidden /></span>
      <div>
        <p className="text-sm opacity-80">{p.name}</p>
        <p className="text-xl font-bold text-balance sm:text-2xl">{p.monthly}</p>
        <p className="text-sm opacity-80">{p.fee}</p>
      </div>
    </div>,
    <div key="versus" className="grid gap-2 sm:grid-cols-2">
      <p className="flex items-start gap-2 rounded-lg bg-white/10 p-3 text-sm"><Check className="mt-0.5 size-4 shrink-0 text-highlight" aria-hidden />{p.pros[0]}</p>
      <p className="flex items-start gap-2 rounded-lg bg-white/10 p-3 text-sm motion-safe:animate-in motion-safe:fade-in motion-safe:delay-1000 motion-safe:duration-700 motion-safe:fill-mode-both"><Minus className="mt-0.5 size-4 shrink-0" aria-hidden />{p.cons[0]}</p>
    </div>,
    <div key="how" className="mx-auto grid w-full max-w-sm gap-2">
      {p.fields.filter((f) => !f.optional).map((f, i) => (
        <div key={f.key} className="flex items-center justify-between gap-3 rounded-lg bg-white/10 px-3 py-2 text-sm">
          <span>{f.label}</span>
          <span className="flex items-center gap-1 text-highlight motion-safe:animate-in motion-safe:zoom-in-75 motion-safe:fade-in motion-safe:duration-500 motion-safe:fill-mode-both" style={{ animationDelay: `${800 + i * 900}ms` }}><ClipboardPaste className="size-4" aria-hidden />הודבק</span>
        </div>
      ))}
      <span className="mt-1 justify-self-start rounded-md bg-highlight px-3 py-1.5 text-sm font-bold text-highlight-foreground motion-safe:animate-in motion-safe:fade-in motion-safe:duration-500 motion-safe:fill-mode-both" style={{ animationDelay: "3000ms" }}>{p.automatic ? "בדוק חיבור ✓" : "שמור ✓"}</span>
    </div>,
  ];
  return <Explainer seconds={p.video.seconds} label={`הסבר קצר: ${p.name}`} scenes={p.video.scenes.map((s, i) => ({ ...s, visual: visuals[i] }))} testId={`video-${p.id}`} autoPlay />;
}
