"use client";

import { Loader2, Lock } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

const DELAYS = [0, 2000, 4000, 8000]; // the provider may need a few seconds to finish its own side

export function PayActions({ token, returned, fixed }: { token: string; returned: boolean; fixed: boolean }) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "opening" | "checking" | "waiting">(returned && !fixed ? "checking" : "idle");
  const [error, setError] = useState("");
  const live = useRef(true);

  const check = useCallback(async () => {
    setState("checking");
    for (const ms of DELAYS) {
      await new Promise((r) => setTimeout(r, ms));
      if (!live.current) return;
      const r = await fetch(`/api/pay/${token}/verify${location.search}`, { method: "POST" }).then((x) => (x.ok ? (x.json() as Promise<{ status: string }>) : null)).catch(() => null);
      if (!live.current) return;
      if (r?.status === "paid") return router.refresh();
    }
    setState("waiting");
  }, [router, token]);

  useEffect(() => {
    live.current = true;
    if (returned && !fixed) void check(); // eslint-disable-line react-hooks/set-state-in-effect -- asks the server once, on arrival
    return () => {
      live.current = false;
    };
  }, [returned, fixed, check]);

  const open = async () => {
    setState("opening");
    setError("");
    try {
      const res = await fetch(`/api/pay/${token}/open`, { method: "POST" });
      const body = (await res.json()) as { url?: string; error?: { message?: string } };
      if (body.url) return void location.assign(body.url);
      setError(body.error?.message ?? "דף התשלום אינו זמין כרגע.");
    } catch {
      setError("אין חיבור. נסו שוב.");
    }
    setState("idle");
  };

  if (state === "checking")
    return <p role="status" className="flex items-center justify-center gap-2 py-4 text-sm font-medium" data-testid="pay-checking"><Loader2 className="size-5 animate-spin" aria-hidden />בודקים מול הספק שהתשלום התקבל…</p>;
  return (
    <div className="grid gap-3 pt-2">
      {state === "waiting" ? <p role="status" className="rounded-lg bg-warning-soft p-3 text-sm text-warning-soft-foreground" data-testid="pay-waiting">עוד לא קיבלנו אישור מהספק. אם שילמתם, אין צורך לשלם שוב: האישור יתעדכן כאן לבד בדקות הקרובות.</p> : null}
      {state === "waiting" ? <Button type="button" variant="outline" className="h-12" onClick={() => void check()}>בדיקה חוזרת</Button> : null}
      <Button type="button" className="h-12 text-base" variant={state === "waiting" ? "ghost" : "default"} disabled={state === "opening"} onClick={() => void open()} data-testid="pay-open">
        {state === "opening" ? <Loader2 className="animate-spin" aria-hidden /> : <Lock aria-hidden />}
        {state === "waiting" ? "עוד לא שילמתי, לדף התשלום" : "לתשלום מאובטח"}
      </Button>
      {fixed ? <p className="text-center text-xs text-muted-foreground">הסכום לתשלום מופיע למעלה. העסק יאשר את התשלום אצלו.</p> : null}
      <p role="alert" className="text-center text-sm font-medium text-destructive empty:hidden">{error}</p>
    </div>
  );
}
