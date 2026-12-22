"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { Mascot } from "@/components/brand/mascot";
import { Explainer, type PlayerScene } from "@/components/payments/explainer";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const Shot = ({ src, mood }: { src: string; mood: "smile" | "wow" | "wink" }) => (
  <div className="relative mx-auto w-full max-w-md ps-14 pb-2">
    <Image src={`/tutorial/${src}.png`} alt="" width={1000} height={620} unoptimized className="w-full rounded-lg border-4 border-white/90 shadow-pop" />
    <Mascot mood={mood} className="absolute start-0 -bottom-2 size-20" />
  </div>
);

const SCENES: PlayerScene[] = [
  { at: 0, title: "נעים להכיר", text: "אני תורי. בפחות מדקה אראה לכם את שלושת הדברים שיעבדו בשבילכם מהיום.", visual: <Mascot className="mx-auto size-36" /> },
  { at: 7, title: "היומן", text: "כל התורים במקום אחד. לקוחות קובעים לבד בקישור שלכם, ואתם מוסיפים תור בלחיצה על שעה פנויה.", visual: <Shot src="calendar" mood="smile" /> },
  { at: 19, title: "תשלומים וחשבוניות", text: "בהגדרות תשלומים עונים על שתי שאלות, מקבלים המלצה ומחברים את הספק שלכם. הכסף עובר ישירות אליכם.", visual: <Shot src="payments" mood="wow" /> },
  { at: 32, title: "קישור תשלום בווטסאפ", text: "בסוף הטיפול לוחצים ״תשלום״, מתקנים את הסכום אם צריך, ושולחים קישור. כשהלקוח משלם, היומן מתעדכן.", visual: <Shot src="whatsapp" mood="wink" /> },
  { at: 45, title: "זהו, אפשר להתחיל", text: "ההדרכה מחכה לכם תמיד בסימן השאלה שלמעלה, ולידה גם הכפתור לפנייה אלינו.", visual: <Mascot mood="wink" className="mx-auto size-36" /> },
];

export function TutorialDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [done, setDone] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[96svh] overflow-y-auto p-4 sm:max-w-xl sm:p-6" data-testid="tutorial">
        <DialogHeader>
          <DialogTitle>הדרכה מהירה</DialogTitle>
          <DialogDescription>50 שניות, ואפשר לדלג בכל רגע.</DialogDescription>
        </DialogHeader>
        <Explainer scenes={SCENES} seconds={50} label="הדרכה מהירה" autoPlay onEnd={() => setDone(true)} testId="tutorial-player" />
        <Button type="button" size="lg" className="h-12 text-base" variant={done ? "default" : "outline"} onClick={onClose} data-testid="tutorial-skip">{done ? "מתחילים לעבוד" : "דלג על ההדרכה"}</Button>
      </DialogContent>
    </Dialog>
  );
}

const SEEN = "tori_tutorial_seen";

/** Opens by itself once, for a business that has just been created (spec §8.1). */
export function FirstRunTutorial({ businessId }: { businessId: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    try {
      if (localStorage.getItem(SEEN) !== businessId) setOpen(true); // eslint-disable-line react-hooks/set-state-in-effect -- browser storage is only readable after mount
    } catch {
      /* storage blocked: do not nag on every visit */
    }
  }, [businessId]);
  const close = () => {
    try {
      localStorage.setItem(SEEN, businessId);
    } catch {
      /* nothing to remember */
    }
    setOpen(false);
  };
  return open ? <TutorialDialog open onClose={close} /> : null;
}
