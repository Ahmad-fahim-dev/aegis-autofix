// ARTEX integration API — programs (scope + rules of engagement container).
// POST body is operator input: program name, scope rules (INCLUDE/EXCLUDE),
// optional seed assets. Agents never write here.
import { NextResponse } from "next/server"
import { z } from "zod"
import { db } from "@/lib/db"
import { readJsonBody } from "@/lib/aegis/http"
import { seedAsset } from "@/lib/aegis/artex/store"

export const dynamic = "force-dynamic"

const ScopeRuleSchema = z.object({
  kind: z.enum(["INCLUDE", "EXCLUDE"]),
  assetType: z.enum(["root_domain", "subdomain", "ip", "cidr", "repo"]),
  pattern: z.string().min(3).max(300),
  note: z.string().max(500).optional(),
})

const AssetSeedSchema = z.object({
  type: z.enum(["root_domain", "subdomain", "ip", "service", "repo"]),
  value: z.string().min(3).max(300),
})

const ProgramSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(2000).default(""),
  roeText: z.string().max(5000).optional(),
  scopeRules: z.array(ScopeRuleSchema).min(1).max(100),
  assets: z.array(AssetSeedSchema).max(100).default([]),
})

export async function GET() {
  const programs = await db.program.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      _count: { select: { scopeRules: true, assets: true, tasks: true } },
      scopeRules: { orderBy: { createdAt: "asc" } },
      assets: { orderBy: { dedupKey: "asc" } },
    },
  })
  return NextResponse.json({
    programs: programs.map((p) => ({
      id: p.id, name: p.name, description: p.description, roeText: p.roeText,
      createdAt: p.createdAt,
      counts: { rules: p._count.scopeRules, assets: p._count.assets, tasks: p._count.tasks },
      // scope + assets for the console's program panel and task-form target
      // binding — read-only views of what the gate enforces
      scopeRules: p.scopeRules.map((r) => ({ id: r.id, kind: r.kind, assetType: r.assetType, pattern: r.pattern, note: r.note })),
      assets: p.assets.map((a) => ({ id: a.id, type: a.type, value: a.value, dedupKey: a.dedupKey, parentId: a.parentId })),
    })),
  })
}

export async function POST(req: Request) {
  const guarded = await readJsonBody(req)
  if (!guarded.ok) return NextResponse.json({ error: guarded.error }, { status: guarded.status })
  const parsed = ProgramSchema.safeParse(guarded.body)
  if (!parsed.success) {
    return NextResponse.json({ error: "Expected { name, scopeRules: [{kind, assetType, pattern}], assets? }" }, { status: 400 })
  }
  const { name, description, roeText, scopeRules, assets } = parsed.data
  const existing = await db.program.findUnique({ where: { name } })
  if (existing) return NextResponse.json({ error: `program "${name}" already exists` }, { status: 409 })

  const program = await db.program.create({
    data: {
      name, description, roeText: roeText ?? null,
      scopeRules: { create: scopeRules.map((r) => ({ kind: r.kind, assetType: r.assetType, pattern: r.pattern, note: r.note ?? null })) },
    },
  })
  // seed assets AFTER the program exists so dedup keys + derived parents attach cleanly
  const seeded: Array<{ dedupKey: string }> = []
  for (const a of assets) {
    const res = await seedAsset(program.id, a.type, a.value)
    seeded.push(res)
  }
  return NextResponse.json(
    { program: { id: program.id, name: program.name }, assets: seeded },
    { status: 201 },
  )
}
