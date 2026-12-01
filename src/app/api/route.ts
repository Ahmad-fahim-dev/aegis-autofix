import { NextResponse } from "next/server";
import { activeRunCount, ENGINE_ADMISSION } from "@/lib/aegis/engine";

export const dynamic = "force-dynamic";

// Liveness probe (audit run-2): replaces the template hello-world stub. Exposes only
// operational state — no secrets, no repo data.
export async function GET() {
  return NextResponse.json({
    ok: true,
    service: "aegis-console",
    engine: {
      activeRuns: activeRunCount(),
      admissionCap: ENGINE_ADMISSION.MAX_ACTIVE_RUNS,
    },
    uptimeSec: Math.round(process.uptime()),
    ts: new Date().toISOString(),
  });
}
