"use client";

import { Pause, Play, RotateCcw, Volume2, VolumeX } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface PlayerScene {
  at: number;
  title: string;
  text: string;
  visual: React.ReactNode;
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/**
 * A short explainer that plays like a video but is drawn by the page: it stays sharp on every screen, weighs nothing, always carries captions, and its words can be fixed
 * without filming again. Narration uses the device's own Hebrew voice when there is one.
 */
export function Explainer({ scenes, seconds, label, autoPlay = false, onEnd, testId }: { scenes: PlayerScene[]; seconds: number; label: string; autoPlay?: boolean; onEnd?: () => void; testId?: string }) {
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(autoPlay);
  const [voice, setVoice] = useState<SpeechSynthesisVoice | null>(null);
  const [sound, setSound] = useState(false);
  const ended = useRef(onEnd);
  useEffect(() => {
    ended.current = onEnd;
  }, [onEnd]);

  useEffect(() => {
    if (!("speechSynthesis" in window)) return;
    const pick = () => setVoice(speechSynthesis.getVoices().find((v) => /^(he|iw)/i.test(v.lang)) ?? null);
    pick();
    speechSynthesis.addEventListener("voiceschanged", pick);
    return () => {
      speechSynthesis.removeEventListener("voiceschanged", pick);
      speechSynthesis.cancel();
    };
  }, []);

  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      const step = (now - last) / 1000;
      last = now;
      setT((x) => Math.min(x + step, seconds));
    }, 100);
    return () => clearInterval(timer);
  }, [playing, seconds]);

  const done = t >= seconds;
  useEffect(() => {
    if (!done) return;
    setPlaying(false); // eslint-disable-line react-hooks/set-state-in-effect -- the clock is the external system that ends the playback
    ended.current?.();
  }, [done]);

  const index = scenes.reduce((n, s, i) => (t >= s.at ? i : n), 0);
  const scene = scenes[index];

  useEffect(() => {
    if (!sound || !voice || !playing) {
      if ("speechSynthesis" in window) speechSynthesis.cancel();
      return;
    }
    const u = new SpeechSynthesisUtterance(scene.text);
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = 1.1;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  }, [sound, voice, playing, scene.text]);

  const toggle = useCallback(() => {
    if (done) setT(0);
    setPlaying((p) => !p || done);
  }, [done]);

  return (
    <section aria-label={label} className="overflow-hidden rounded-xl border bg-hero text-hero-foreground" data-testid={testId} data-playing={playing}>
      <div className="relative grid min-h-44 place-items-center overflow-hidden p-5" key={index}>
        <div aria-hidden className="pointer-events-none absolute -end-10 -top-10 size-40 rounded-full bg-primary/40 blur-3xl" />
        <div className="relative w-full motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-3 motion-safe:duration-500">{scene.visual}</div>
      </div>
      <div className="grid gap-1 px-5 pb-4">
        <h4 className="text-sm font-bold text-highlight">{scene.title}</h4>
        <p className="min-h-20 text-sm leading-relaxed" data-testid={testId ? `${testId}-caption` : undefined}>{scene.text}</p>
      </div>
      <div className="flex items-center gap-2 border-t border-white/15 px-3 py-2">
        <Button type="button" size="icon" variant="ghost" className="text-current hover:bg-white/10 hover:text-current" onClick={toggle} aria-label={playing ? "השהיה" : done ? "ניגון מחדש" : "ניגון"} data-testid={testId ? `${testId}-toggle` : undefined}>
          {playing ? <Pause aria-hidden /> : done ? <RotateCcw aria-hidden /> : <Play aria-hidden />}
        </Button>
        <div className="flex flex-1 gap-1">
          {scenes.map((s, i) => {
            const end = scenes[i + 1]?.at ?? seconds;
            const part = Math.min(Math.max((t - s.at) / (end - s.at), 0), 1);
            return (
              <button key={s.at} type="button" onClick={() => setT(s.at)} aria-label={`מעבר אל: ${s.title}`} aria-current={i === index ? "step" : undefined} className="group flex h-11 min-w-7 items-center" style={{ flexGrow: end - s.at }}>
                <span className="block h-1.5 w-full overflow-hidden rounded-full bg-white/25 group-hover:bg-white/40">
                  <span className="block h-full rounded-full bg-highlight" style={{ width: `${part * 100}%` }} />
                </span>
              </button>
            );
          })}
        </div>
        <bdi className="w-20 shrink-0 text-center whitespace-nowrap text-xs tabular-nums">{clock(t)} / {clock(seconds)}</bdi>
        {voice ? (
          <Button type="button" size="icon" variant="ghost" className={cn("text-current hover:bg-white/10 hover:text-current", !sound && "opacity-70")} aria-pressed={sound} aria-label="קריינות" onClick={() => setSound((v) => !v)}>
            {sound ? <Volume2 aria-hidden /> : <VolumeX aria-hidden />}
          </Button>
        ) : null}
      </div>
    </section>
  );
}
