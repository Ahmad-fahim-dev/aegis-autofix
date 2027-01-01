// ARTEX integration API — tasks (per-task exploration containers).
// POST creates a task with an open goal node. Feature flags are per-task and
// default OFF; the operator opts a task in by passing them explicitly.
import { NextResponse } from "next/server"
import { z } from "zod"
import { db } from "@/lib/db"
import { readJsonBody } from "@/lib/aegis/http"

export const dynamic = "force-dynamic"

const TaskSchema = z.object({
  programId: z.string().min(5).max(64),
  goal: z.string().min(10).max(2000),
  // per-task feature flags; all default to false when omitted
  flags: z
    .object({
      "artex.gate": z.boolean().optional(),
      "artex.engine": z.boolean().optional(),
      "artex.coverage": z.boolean().optional(),
    })
    .default({}),
  // optional ordered chain steps (ARTEX shared todolist): prereq step keys must
  // be satisfied before a step dispatches; each step may bind a target asset
  // of the program (validated below) that the planner passes into the intent
  todolist: z
    .array(
      z.object({
        stepKey: z.string().min(2).max(64),
        description: z.string().min(3).max(500),
        prereq: z.array(z.string().min(2).max(64)).max(10).default([]),
        order: z.number().int().min(0).max(1000).default(0),
        target: z.object({ assetId: z.string().max(64).optional(), dedupKey: z.string().max(400).optional() }).optional(),
        tool: z.string().min(3).max(64).optional(),
      }),
    )
    .max(50)
    .default([]),
})

export async function GET(req: Request) {
  const url = new URL(req.url)
  const programId = url.searchParams.get("programId")
  const tasks = await db.task.findMany({
    where: programId ? { programId } : undefined,
    orderBy: { createdAt: "desc" },
    take: 25,
    include: { _count: { select: { nodes: true, approvals: true, traces: true, runs: true } } },
  })
  return NextResponse.json({
    tasks: tasks.map((t) => ({
      id: t.id, programId: t.programId, goal: t.goal, status: t.status,
      flags: JSON.parse(t.flagsJson || "{}"), rounds: t.rounds,
      createdAt: t.createdAt,
      counts: { nodes: t._count.nodes, approvals: t._count.approvals, traces: t._count.traces, runs: t._count.runs },
    })),
  })
}

export async function POST(req: Request) {
  const guarded = await readJsonBody(req)
  if (!guarded.ok) return NextResponse.json({ error: guarded.error }, { status: guarded.status })
  const parsed = TaskSchema.safeParse(guarded.body)
  if (!parsed.success) {
    return NextResponse.json({ error: "Expected { programId, goal, flags?, todolist? } — goal must be at least 10 chars" }, { status: 400 })
  }
  const { programId, goal, flags, todolist } = parsed.data
  const program = await db.program.findUnique({ where: { id: programId }, include: { assets: true } })
  if (!program) return NextResponse.json({ error: "program not found" }, { status: 404 })

  // prereq keys must reference steps inside the same todolist (no dangling chains)
  const stepKeys = new Set(todolist.map((s) => s.stepKey))
  const dangling = todolist.flatMap((s) => s.prereq.filter((p) => !stepKeys.has(p)))
  if (dangling.length > 0) {
    return NextResponse.json({ error: `todolist prereq keys not in this todolist: ${dangling.join(", ")}` }, { status: 400 })
  }
  // step targets must resolve to assets of THIS program (defense in depth —
  // the gate re-checks every call at execution time)
  const programAssetIds = new Set(program.assets.map((a) => a.id))
  const programDedupKeys = new Set(program.assets.map((a) => a.dedupKey))
  const badTargets = todolist.filter(
    (s) => s.target && !((s.target.assetId && programAssetIds.has(s.target.assetId)) || (s.target.dedupKey && programDedupKeys.has(s.target.dedupKey))),
  )
  if (badTargets.length > 0) {
    return NextResponse.json({ error: `todolist step target not an asset of this program: ${badTargets.map((s) => s.stepKey).join(", ")}` }, { status: 400 })
  }
  // a requested tool must be on the auto-allowlist — anything else would just
  // queue for a human at the gate, but failing at seed time is the clearer contract
  const { AUTO_APPROVED_TOOLS } = await import("@/lib/aegis/artex/gate")
  const badTools = todolist.filter((s) => s.tool !== undefined && !AUTO_APPROVED_TOOLS.has(s.tool))
  if (badTools.length > 0) {
    return NextResponse.json({ error: `todolist step tool not on the auto-allowlist: ${badTools.map((s) => s.tool).join(", ")}` }, { status: 400 })
  }

  // absent flags are simply omitted from flagsJson — every reader treats
  // "not true" as off, so the default is {} = all-off (per-task, fail closed)
  const flagsOn = Object.fromEntries(Object.entries(flags).filter(([, v]) => v === true))
  const task = await db.task.create({
    data: {
      programId,
      goal,
      flagsJson: JSON.stringify(flagsOn),
      nodes: { create: { kind: "goal", state: "open", payloadJson: JSON.stringify({ goal }), priority: 0, origin: "operator" } },
      ...(todolist.length > 0
        ? { todolist: { create: todolist.map((s) => ({ stepKey: s.stepKey, description: s.description, prereqJson: JSON.stringify(s.prereq), targetJson: s.target ? JSON.stringify(s.target) : null, tool: s.tool ?? null, status: "pending", order: s.order })) } }
        : {}),
    },
  })
  return NextResponse.json(
    { task: { id: task.id, goal: task.goal, flags: JSON.parse(task.flagsJson), status: task.status } },
    { status: 201 },
  )
}
