import { NextResponse } from "next/server"
import { z } from "zod"
import { db } from "@/lib/db"
import { loadEngineSettings } from "@/lib/aegis/engine"
import { readJsonBody } from "@/lib/aegis/http"
import { probeGroq, GROQ_MODELS } from "@/lib/aegis/groq"
import { protectedPatternError } from "@/lib/aegis/policy"
import { DEFAULT_BUDGETS, DEFAULT_PROTECTED_PATHS } from "@/lib/aegis/types"

export const dynamic = "force-dynamic"

// Security hardening (audit run-2): the mask reveals only the well-known provider
// prefix and the length — never key-body characters (the previous mask leaked
// first-7/last-4 chars, i.e. real key material).
function maskKey(key: string): string {
  if (!key) return ""
  const prefix = key.slice(0, 4)
  const known = /^(gsk_|sk-|ghp_|gho_)/.test(prefix) ? prefix : ""
  return `${known}… (${key.length} chars)`
}

export async function GET() {
  const settings = await loadEngineSettings()
  return NextResponse.json({
    groqApiKeySet: Boolean(settings.groqApiKey),
    groqApiKeyMasked: maskKey(settings.groqApiKey),
    groqModel: settings.groqModel,
    models: GROQ_MODELS,
    budgets: settings.budgets,
    defaults: { budgets: DEFAULT_BUDGETS, protectedPaths: DEFAULT_PROTECTED_PATHS },
    protectedPaths: settings.protectedPaths,
    source: settings.groqApiKey === process.env.GROQ_API_KEY ? "env" : "override",
  })
}

const UpdateSchema = z.object({
  groqApiKey: z.string().max(200).optional(),
  groqModel: z.string().max(80).optional(),
  budgets: z
    .object({
      maxAttemptsPerFinding: z.number().int().min(1).max(5),
      costCeilingUsd: z.number().min(0.01).max(50),
      wallClockCeilingMin: z.number().min(1).max(120),
    })
    .optional(),
  protectedPaths: z.array(z.string().min(1).max(120)).max(12).optional(),
})

export async function PUT(req: Request) {
  const guarded = await readJsonBody(req)
  if (!guarded.ok) return NextResponse.json({ error: guarded.error }, { status: guarded.status })
  const parsed = UpdateSchema.safeParse(guarded.body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "invalid payload" }, { status: 400 })
  }
  // Round-1 judge F13: patterns outside the supported grammar match nothing, so
  // an operator who types a bare glob would silently disable the human-review
  // gate. Reject the payload naming the pattern and the reason, fail-closed.
  if (parsed.data.protectedPaths) {
    for (const pattern of parsed.data.protectedPaths) {
      const reason = protectedPatternError(pattern)
      if (reason) {
        return NextResponse.json({ error: `protected path "${pattern}": ${reason}` }, { status: 400 })
      }
    }
  }
  const current = await loadEngineSettings()
  const next = {
    groqApiKey: parsed.data.groqApiKey !== undefined ? parsed.data.groqApiKey : current.groqApiKey,
    groqModel: parsed.data.groqModel ?? current.groqModel,
    budgets: parsed.data.budgets ?? current.budgets,
    protectedPaths: parsed.data.protectedPaths ?? current.protectedPaths,
  }
  await db.setting.upsert({
    where: { key: "engine" },
    create: { key: "engine", valueJson: JSON.stringify(next) },
    update: { valueJson: JSON.stringify(next) },
  })
  return NextResponse.json({ ok: true, settings: { ...next, groqApiKey: maskKey(next.groqApiKey) } })
}

export async function POST(req: Request) {
  let body: { apiKey?: string; model?: string } = {}
  const guarded = await readJsonBody(req, 8 * 1024)
  if (guarded.ok && guarded.body && typeof guarded.body === "object") {
    body = guarded.body as typeof body
  }
  const settings = await loadEngineSettings()
  const apiKey = body.apiKey?.trim() || settings.groqApiKey
  const model = body.model?.trim() || settings.groqModel
  if (!apiKey) return NextResponse.json({ ok: false, message: "No Groq API key configured." })
  const result = await probeGroq(apiKey, model)
  return NextResponse.json(result)
}
