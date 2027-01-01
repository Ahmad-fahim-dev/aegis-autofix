// ARTEX integration API — human decision on a pending approval (Phase 2).
// Only pending rows can be settled (enforced by the conditional update in the
// store); decidedBy records who decided — the attribution the guardrails
// require. RBAC itself is a documented follow-up (audit Section 4, gap G9).
import { NextResponse } from "next/server"
import { z } from "zod"
import { db } from "@/lib/db"
import { readJsonBody } from "@/lib/aegis/http"
import { decideApproval } from "@/lib/aegis/artex/gate"
import { prismaGateStore } from "@/lib/aegis/artex/store"

export const dynamic = "force-dynamic"

const DecideSchema = z.object({
  decision: z.enum(["APPROVED", "REJECTED"]),
  decidedBy: z.string().min(2).max(120),
  note: z.string().max(2000).optional(),
})

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) return NextResponse.json({ error: "invalid approval id" }, { status: 400 })

  const guarded = await readJsonBody(req)
  if (!guarded.ok) return NextResponse.json({ error: guarded.error }, { status: guarded.status })
  const parsed = DecideSchema.safeParse(guarded.body)
  if (!parsed.success) {
    return NextResponse.json({ error: "Expected { decision: APPROVED | REJECTED, decidedBy, note? }" }, { status: 400 })
  }

  const settled = await decideApproval(prismaGateStore, id, parsed.data.decision, parsed.data.decidedBy)
  if (!settled) {
    return NextResponse.json({ error: "approval not found or already decided (only pending rows can be settled)" }, { status: 409 })
  }
  if (parsed.data.note) {
    // note is appended to the row's audit evidence, never replacing the decision trail
    const row = await db.toolApproval.findUnique({ where: { id } })
    if (row) {
      const evidence = JSON.parse(row.scopeCheckJson || "{}") as Record<string, unknown>
      await db.toolApproval.update({ where: { id }, data: { scopeCheckJson: JSON.stringify({ ...evidence, humanNote: parsed.data.note }) } })
    }
  }
  return NextResponse.json({ approval: { id, status: parsed.data.decision === "APPROVED" ? "allowed" : "denied" } })
}
