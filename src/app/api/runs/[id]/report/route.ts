import { NextResponse } from "next/server"
import { db } from "@/lib/db"

export const dynamic = "force-dynamic"

// Report export: Markdown, HTML, or the staged pull-request payload.
// Security hardening (audit run-2): the HTML export is served as an attachment —
// the report body interpolates scanned-repo content, so even though every field
// is escaped at build time, the browser is never asked to render it inline in
// the console origin (defense-in-depth against stored markup).
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) return NextResponse.json({ error: "invalid run id" }, { status: 400 })
  const format = new URL(req.url).searchParams.get("format") ?? "md"
  const run = await db.run.findUnique({ where: { id } })
  if (!run) return NextResponse.json({ error: "run not found" }, { status: 404 })

  const slug = (run.repoName || "repo").replace(/[^\w.-]/g, "_")

  if (format === "md") {
    if (!run.reportMd) return NextResponse.json({ error: "report not ready" }, { status: 404 })
    return new NextResponse(run.reportMd, {
      headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        "Content-Disposition": `attachment; filename="aegis-report-${slug}-${run.commitSha ?? "head"}.md"`,
      },
    })
  }
  if (format === "html") {
    if (!run.reportHtml) return NextResponse.json({ error: "report not ready" }, { status: 404 })
    return new NextResponse(run.reportHtml, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": `attachment; filename="aegis-report-${slug}-${run.commitSha ?? "head"}.html"`,
      },
    })
  }
  if (format === "pr") {
    if (!run.prPayloadJson) return NextResponse.json({ error: "no PR payload (report-only run)" }, { status: 404 })
    // guard against corrupt stored JSON — previously a malformed row 500'd the route
    let pr: { title: string; body: string }
    try {
      pr = JSON.parse(run.prPayloadJson) as { title: string; body: string }
    } catch {
      return NextResponse.json({ error: "stored PR payload is malformed" }, { status: 500 })
    }
    return NextResponse.json({ pr })
  }
  return NextResponse.json({ error: "unknown format (md | html | pr)" }, { status: 400 })
}
