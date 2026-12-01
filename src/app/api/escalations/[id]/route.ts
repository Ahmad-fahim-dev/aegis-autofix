import { NextResponse } from "next/server"
import { z } from "zod"
import { db } from "@/lib/db"
import { readJsonBody } from "@/lib/aegis/http"

export const dynamic = "force-dynamic"

const ResolveSchema = z.object({
  action: z.enum(["APPROVE", "REJECT"]),
  note: z.string().max(500).optional(),
})

// Approve/Reject a human-review escalation. Approve keeps the fix (finding -> APPROVED);
// Reject closes it out (finding -> REJECTED). AEGIS never merges — a human decides.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const guarded = await readJsonBody(req)
  if (!guarded.ok) return NextResponse.json({ error: guarded.error }, { status: guarded.status })
  const parsed = ResolveSchema.safeParse(guarded.body)
  if (!parsed.success) {
    return NextResponse.json({ error: "Expected { action: APPROVE | REJECT, note? }" }, { status: 400 })
  }
  const esc = await db.escalation.findUnique({ where: { id } })
  if (!esc) return NextResponse.json({ error: "escalation not found" }, { status: 404 })
  if (esc.status !== "OPEN") return NextResponse.json({ error: "escalation already resolved" }, { status: 409 })

  const status = parsed.data.action === "APPROVE" ? "APPROVED" : "REJECTED"
  await db.escalation.update({
    where: { id },
    data: {
      status,
      resolvedAt: new Date(),
      note: parsed.data.note ?? esc.note,
    },
  })
  if (esc.findingId) {
    await db.finding
      .update({
        where: { id: esc.findingId },
        data: { status: status === "APPROVED" ? "HUMAN_APPROVED" : "HUMAN_REJECTED" },
      })
      .catch(() => {})
  }
  return NextResponse.json({ ok: true, status })
}
