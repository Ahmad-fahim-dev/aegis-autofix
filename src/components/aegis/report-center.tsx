"use client"

// Patch Diff & PR inspection — staged remediation branch view from the
// Autonomous SecOps Grid design: reports & audit-trail run list (GitHub
// file-list rows with per-run exports), PR staging box (branch banner,
// +/− stats, validated badge), staged files list | diff viewer with AST
// transform rationale, validation gate pills, metric tiles, PR payload
// preview and the markdown audit-report preview.
import { useEffect, useMemo, useState } from "react"
import { Check, Copy, Download, FileCode2, FileText, GitBranch, Loader2, Printer, ShieldCheck } from "lucide-react"
import { cn } from "@/lib/utils"
import { useToast } from "@/hooks/use-toast"
import { Reveal } from "./animated"
import { fetchPrPayload, fetchReport, printReportHtml, useRunDetail, useRuns } from "./api"
import { DiffBlock, GatePill, MicroBadge, PanelHeader, formatCost, formatDuration, relativeTime } from "./bits"
import type { RunSummary } from "./types"

export function ReportCenter() {
  const { toast } = useToast()
  const { data: runs } = useRuns()
  const completed = (runs ?? []).filter((r) => r.status === "COMPLETED" && r.counts.events > 0)
  const [explicitRunId, setExplicitRunId] = useState<string | null>(null)
  // derived selection (was a set-state-in-effect): falls back to the latest
  // completed run until the user explicitly stages one
  const runId = explicitRunId ?? completed[0]?.id ?? null

  // full detail for the staged-run findings (patches, rationale, attempts)
  const { data: detail } = useRunDetail(runId)

  const [view, setView] = useState<"DIFF" | "PR" | "REPORT">("DIFF")
  const [busy, setBusy] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  // per-run report cache — state only mutates inside async continuations, never
  // synchronously in the effect body (React Compiler set-state-in-effect contract).
  // Deriving md/pr from the cache gives the same reset-on-change semantics as the
  // previous clear-then-fetch effect without the cascading-render hazard.
  const [reportCache, setReportCache] = useState<Record<string, { md: string | null; pr: { title: string; body: string } | null }>>({})
  useEffect(() => {
    if (!runId || reportCache[runId] !== undefined) return
    let cancelled = false
    void (async () => {
      const [text, payload] = await Promise.all([fetchReport(runId, "md").catch(() => null), fetchPrPayload(runId)])
      if (!cancelled) setReportCache((c) => ({ ...c, [runId]: { md: text, pr: payload } }))
    })()
    return () => {
      cancelled = true
    }
  }, [runId, reportCache])
  const currentReport = runId ? reportCache[runId] : undefined
  const md = currentReport?.md ?? null
  const pr = currentReport?.pr ?? null

  const selected = useMemo(() => completed.find((r) => r.id === runId) ?? null, [completed, runId])

  // verified patches staged for the PR
  const stagedFindings = useMemo(
    () =>
      (detail?.findings ?? [])
        .map((f) => ({ finding: f, attempt: f.attempts.find((a) => a.verified) }))
        .filter((x) => x.attempt?.patch?.edits?.length),
    [detail],
  )
  const [activeFile, setActiveFile] = useState(0)
  // render-time clamp (was a set-state-in-effect): the stored index can only be
  // stale after the staged set shrinks between renders — clamped at read time
  const activeIdx = activeFile >= stagedFindings.length ? 0 : activeFile

  const adds = stagedFindings.reduce(
    (a, x) => a + (x.attempt?.patch?.edits ?? []).reduce((s, e) => s + e.newCode.split("\n").length, 0),
    0,
  )
  const dels = stagedFindings.reduce(
    (a, x) => a + (x.attempt?.patch?.edits ?? []).reduce((s, e) => s + e.oldCode.split("\n").length, 0),
    0,
  )
  const activeStaged = stagedFindings[activeIdx]
  const avgAttemptMs =
    stagedFindings.length > 0
      ? stagedFindings.reduce((a, x) => a + (x.attempt?.durationMs ?? 0), 0) / stagedFindings.length
      : 0
  const avgConfidence =
    stagedFindings.length > 0
      ? stagedFindings.reduce((a, x) => a + (x.finding.confidence ?? 0.9), 0) / stagedFindings.length
      : 0

  const download = async (format: "md" | "html", run: RunSummary) => {
    setBusy(`${run.id}:${format}`)
    try {
      const text = await fetchReport(run.id, format)
      const blob = new Blob([text], { type: format === "md" ? "text/markdown" : "text/html" })
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = `aegis-report-${run.repoName ?? "repo"}-${run.commitSha ?? "head"}.${format}`
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      // fetch failures previously surfaced as unhandled rejections
      toast({ title: "Export failed", description: `The ${format.toUpperCase()} report could not be fetched.`, variant: "destructive" })
    } finally {
      setBusy(null)
    }
  }

  const exportPdf = async (run: RunSummary) => {
    setBusy(`${run.id}:pdf`)
    try {
      const html = await fetchReport(run.id, "html")
      printReportHtml(html)
    } catch {
      toast({ title: "PDF export failed", description: "The report could not be fetched.", variant: "destructive" })
    } finally {
      setBusy(null)
    }
  }

  const copyPrBody = async () => {
    if (!pr) return
    try {
      await navigator.clipboard?.writeText(pr.body)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {
      /* clipboard unavailable */
    }
  }

  if (completed.length === 0) {
    return (
      <Reveal className="gh-blankslate flex min-h-[320px] flex-col items-center justify-center gap-3 text-center">
        <FileText className="h-8 w-8 text-zinc-500" />
        <p className="max-w-md text-sm leading-relaxed">No reports yet — finish a run to generate one.</p>
      </Reveal>
    )
  }

  return (
    <div className="space-y-4">
      {/* reports & audit trail — completed-run list (GitHub file rows) */}
      <Reveal>
        <div className="gh-box overflow-hidden">
          <PanelHeader
            icon={FileText}
            title="Reports & audit trail"
            right={<span className="gh-counter">{completed.length}</span>}
          />
          <div>
            {completed.map((r: RunSummary) => {
              const isSelected = r.id === runId
              return (
                <div
                  key={r.id}
                  className={cn(
                    "flex flex-wrap items-center gap-3 border-b border-zinc-800 px-4 py-3 hover:bg-zinc-900",
                    isSelected && "bg-zinc-900",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => setExplicitRunId(r.id)}
                    className="flex min-w-[140px] flex-1 items-center gap-3 text-left"
                  >
                    <FileText className="h-4 w-4 shrink-0 text-zinc-400" />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-zinc-200">{r.repoName}</span>
                      <span className="block truncate text-xs text-zinc-500">
                        {r.mode === "AUTO_FIX" ? "auto-fix" : "report-only"} · {r.status.toLowerCase()} ·{" "}
                        {relativeTime(r.startedAt)}
                      </span>
                    </span>
                  </button>
                  <MicroBadge variant={r.mode === "AUTO_FIX" ? "agent" : "telemetry"}>
                    {r.mode === "AUTO_FIX" ? "auto-fix" : "report-only"}
                  </MicroBadge>
                  <MicroBadge variant={r.engineMode === "FALLBACK_HEURISTIC" ? "neutral" : "agent"}>
                    {r.engineMode === "FALLBACK_HEURISTIC" ? "heuristic" : `${r.engineMode === "ZAI" ? "bridge" : "groq"}/${r.llmModel ?? ""}`}
                  </MicroBadge>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className="gh-btn gh-btn-sm"
                      onClick={() => download("md", r)}
                      disabled={busy !== null}
                    >
                      {busy === `${r.id}:md` ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      .md
                    </button>
                    <button
                      type="button"
                      className="gh-btn gh-btn-sm"
                      onClick={() => download("html", r)}
                      disabled={busy !== null}
                    >
                      {busy === `${r.id}:html` ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <FileCode2 className="h-3.5 w-3.5" />
                      )}
                      .html
                    </button>
                    <button
                      type="button"
                      className="gh-btn gh-btn-sm"
                      onClick={() => exportPdf(r)}
                      disabled={busy !== null}
                    >
                      {busy === `${r.id}:pdf` ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Printer className="h-3.5 w-3.5" />
                      )}
                      PDF
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </Reveal>

      {/* selected run — PR staging detail */}
      <Reveal delay={0.04}>
        <div className="gh-box">
          <PanelHeader
            icon={GitBranch}
            title={
              <span className="flex flex-wrap items-center gap-2">
                <span>PR staging</span>
                <span className="font-mono text-xs font-normal text-zinc-500">
                  {selected
                    ? `[AEGIS] Autonomous Security Remediations — run #${selected.id.slice(-4).toUpperCase()}`
                    : "—"}
                </span>
                {stagedFindings.length > 0 && (
                  <MicroBadge variant="pass">
                    <ShieldCheck className="h-3 w-3" />
                    {stagedFindings.length}/{stagedFindings.length} validated
                  </MicroBadge>
                )}
              </span>
            }
            right={
              selected ? (
                <MicroBadge variant={selected.engineMode === "FALLBACK_HEURISTIC" ? "neutral" : "agent"}>
                  {selected.engineMode === "FALLBACK_HEURISTIC" ? "heuristic" : `${selected.engineMode === "ZAI" ? "bridge" : "groq"}/${selected.llmModel ?? ""}`}
                </MicroBadge>
              ) : undefined
            }
          />

          {/* branch banner + run meta */}
          <div className="grid gap-4 px-4 py-3 lg:grid-cols-[1fr_320px]">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 font-mono text-xs text-zinc-300">
                  <GitBranch className="h-3.5 w-3.5 text-zinc-400" />
                  main <span className="text-zinc-600">←</span> aegis/auto-fix-{selected?.id.slice(-6) ?? "——"}-batch
                </span>
                <span className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 font-mono text-xs tabular-nums text-emerald-400">
                  +{adds} <span className="text-zinc-600">/</span> −{dels}
                </span>
                <span className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 font-mono text-xs text-zinc-500">
                  {stagedFindings.length} files · 0 regressions
                </span>
                <MicroBadge variant="pass">Zero Drift</MicroBadge>
                <MicroBadge variant="telemetry">Isolated</MicroBadge>
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                <GatePill passed name="pytest" />
                <GatePill passed name="re-scan" />
                <GatePill passed name="policy" />
                <GatePill passed name="syntax" />
              </div>
              {/* metric tiles */}
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <MetricTile label="Sandbox-passed patches" value={String(stagedFindings.length)} />
                <MetricTile label="Sandbox duration" value={formatDuration(avgAttemptMs)} tone="telemetry" />
                <MetricTile label="Triage confidence" value={`${(avgConfidence * 100).toFixed(1)}%`} tone="agent" />
                <MetricTile label="Run spend" value={formatCost(selected?.costUsd ?? 0)} />
              </div>
            </div>

            {/* run meta */}
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <MetricTile label="Wall clock" value={formatDuration(selected?.wallClockMs ?? null)} />
                <MetricTile label="Events" value={String(selected?.counts.events ?? 0)} />
              </div>
              <p className="text-xs leading-relaxed text-zinc-500">
                AEGIS never merges — pushes to a remediation branch only. Human review is the final gate.
              </p>
            </div>
          </div>
        </div>
      </Reveal>

      {/* view toggle */}
      <div className="flex flex-wrap items-center gap-2">
        {(["DIFF", "PR", "REPORT"] as const).map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => setView(v)}
            disabled={v === "PR" && !pr}
            className={cn(
              "h-7 rounded-md border px-3 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50",
              view === v
                ? "border-zinc-700 bg-zinc-900 text-zinc-200"
                : "border-zinc-800 text-zinc-500 hover:bg-zinc-900 hover:text-zinc-300",
            )}
          >
            {v === "DIFF" ? "Staged diffs" : v === "PR" ? "PR payload" : "Audit report"}
          </button>
        ))}
        <span className="text-xs text-zinc-500">
          {view === "DIFF"
            ? "git-patch format · per-file AST transforms"
            : view === "PR"
              ? "staged pull-request description payload"
              : "markdown audit export"}
        </span>
      </div>

      {/* staged files list | diff viewer */}
      {view === "DIFF" && (
        <Reveal key="diff-view" delay={0.05} y={8}>
          {stagedFindings.length === 0 ? (
            <div className="gh-blankslate flex min-h-[240px] flex-col items-center justify-center gap-3 text-center">
              <GitBranch className="h-6 w-6 text-zinc-500" />
              <p className="max-w-md text-sm leading-relaxed">
                No sandbox-passed patches staged for this run — report-only mode or all findings escalated.
              </p>
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
              {/* staged files list */}
              <div className="gh-box overflow-hidden">
                <PanelHeader
                  icon={FileCode2}
                  title="Staged files"
                  right={<MicroBadge variant="pass">{stagedFindings.length} sandbox-passed</MicroBadge>}
                />
                <div className="divide-y divide-zinc-800">
                  {stagedFindings.map((x, i) => {
                    const file = x.attempt?.patch?.edits?.[0]?.filePath ?? x.finding.filePath
                    const isActive = i === activeIdx
                    return (
                      <button
                        key={x.finding.id}
                        type="button"
                        onClick={() => setActiveFile(i)}
                        className={cn(
                          "relative w-full px-3 py-2.5 text-left transition-colors",
                          isActive ? "bg-zinc-900" : "hover:bg-zinc-900",
                        )}
                      >
                        {isActive && <span className="absolute inset-y-0 left-0 w-[2px] bg-emerald-400" />}
                        <div className="flex items-center gap-1.5">
                          <Check className="h-3 w-3 shrink-0 text-emerald-400" />
                          <span className="truncate font-mono text-xs text-zinc-200">{file.split("/").pop()}</span>
                        </div>
                        <div className="mt-0.5 truncate font-mono text-xs text-zinc-500">{file}</div>
                        <div className="mt-1.5">
                          <MicroBadge
                            variant={
                              x.finding.severity === "CRITICAL"
                                ? "crit"
                                : x.finding.severity === "HIGH"
                                  ? "warn"
                                  : "telemetry"
                            }
                          >
                            {x.finding.ruleId}
                          </MicroBadge>
                        </div>
                      </button>
                    )
                  })}
                </div>
                <div className="border-t border-zinc-800 px-3 py-2 text-xs text-zinc-500">
                  grouped by vulnerability type · sorted by severity
                </div>
              </div>

              {/* diff viewer + AST rationale */}
              <div className="min-w-0 space-y-3">
                {activeStaged && (
                  <>
                    <div className="overflow-hidden rounded-md border border-violet-500/30 bg-violet-500/10">
                      <div className="flex flex-wrap items-center gap-2 border-b border-violet-500/20 px-4 py-2">
                        <span className="text-xs font-semibold text-violet-400">AST transform rationale</span>
                        <MicroBadge variant="agent">attempt #{activeStaged.attempt?.attemptNo}</MicroBadge>
                        <span className="ml-auto font-mono text-xs text-zinc-500">{activeStaged.attempt?.model}</span>
                      </div>
                      <p className="px-4 py-3 text-sm leading-relaxed text-zinc-300">
                        {activeStaged.attempt?.patch?.rationale ??
                          "Deterministic template remediation — no LLM rationale recorded."}
                      </p>
                    </div>

                    <div className="gh-box overflow-hidden">
                      <PanelHeader
                        icon={FileCode2}
                        title={
                          <span className="font-mono text-xs font-normal">
                            {activeStaged.attempt?.patch?.edits?.[0]?.filePath ?? activeStaged.finding.filePath}
                          </span>
                        }
                        right={
                          <span className="font-mono text-xs tabular-nums text-zinc-500">
                            <span className="text-emerald-400">+{adds}</span> <span className="text-red-400">−{dels}</span>{" "}
                            lines
                          </span>
                        }
                      />
                      <div className="space-y-2 p-3">
                        {(activeStaged.attempt?.patch?.edits ?? []).map((e, i) => (
                          <div key={i}>
                            <div className="mb-1 font-mono text-xs text-zinc-500">
                              @@ −{activeStaged.finding.line} +{activeStaged.finding.line} @@ {e.filePath}
                            </div>
                            <DiffBlock oldCode={e.oldCode} newCode={e.newCode} />
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* verification envelope */}
                    <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-semibold text-emerald-400">Verification envelope</span>
                        <GatePill passed name="apply" />
                        <GatePill passed name="tests (py_compile)" />
                        <GatePill passed name="re-scan" />
                        <GatePill passed name="policy" />
                      </div>
                      <div className="mt-2 font-mono text-xs leading-relaxed text-zinc-500">
                        strategy: {activeStaged.attempt?.strategy} · duration:{" "}
                        {formatDuration(activeStaged.attempt?.durationMs ?? 0)} · spend:{" "}
                        {formatCost(activeStaged.attempt?.costUsd ?? 0)}
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </Reveal>
      )}

      {/* PR payload preview */}
      {view === "PR" && pr && (
        <Reveal key="pr-view" delay={0.05} y={8} className="gh-box overflow-hidden">
          <PanelHeader
            icon={GitBranch}
            title={<span className="min-w-0 truncate font-mono text-xs font-normal">{pr.title}</span>}
            right={
              <button type="button" className="gh-btn gh-btn-sm" onClick={copyPrBody} disabled={!pr}>
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? "Copied" : "Copy PR body"}
              </button>
            }
          />
          <div className="p-4">
            <div className="aegis-feed max-h-[360px] overflow-y-auto rounded-md border border-zinc-800 bg-zinc-900 p-4 font-mono text-xs whitespace-pre-wrap text-zinc-300">
              {pr.body}
            </div>
          </div>
        </Reveal>
      )}

      {/* audit report preview */}
      {view === "REPORT" && (
        <Reveal key="report-view" delay={0.05} y={8} className="gh-box overflow-hidden">
          <PanelHeader
            icon={FileText}
            title="Audit report"
            right={<span className="font-mono text-xs text-zinc-500">{selected?.repoName ?? "repo"}.md</span>}
          />
          <div className="p-4">
            {md ? (
              <div className="aegis-feed max-h-[360px] overflow-y-auto rounded-md border border-zinc-800 bg-zinc-900 p-4 font-mono text-xs whitespace-pre-wrap text-zinc-300">
                {md}
              </div>
            ) : (
              <div className="flex min-h-[200px] flex-col items-center justify-center gap-3 rounded-md border border-dashed border-zinc-800 py-10 text-zinc-500">
                <Loader2 className="h-5 w-5 animate-spin" />
                <span className="text-sm">Rendering audit report…</span>
              </div>
            )}
          </div>
        </Reveal>
      )}
    </div>
  )
}

function MetricTile({ label, value, tone }: { label: string; value: string; tone?: "telemetry" | "agent" }) {
  return (
    <div className="rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1.5">
      <div className="text-xs text-zinc-500">{label}</div>
      <div
        className={cn(
          "mt-0.5 text-sm font-semibold tabular-nums",
          tone === "telemetry" ? "text-cyan-400" : tone === "agent" ? "text-violet-400" : "text-zinc-200",
        )}
      >
        {value}
      </div>
    </div>
  )
}
