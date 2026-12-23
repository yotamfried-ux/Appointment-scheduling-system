import { NextResponse } from "next/server";

// Liveness only: never touches the DB (docs/03 OPS-03). Readiness comes with the DB module.
export const dynamic = "force-dynamic";

export function GET() {
  const releaseSha = process.env.RELEASE_SHA; // set by the release pipeline: it proves which commit is answering
  return NextResponse.json({ status: "ok", ...(releaseSha ? { releaseSha } : {}) }, { headers: { "Cache-Control": "no-store" } });
}
