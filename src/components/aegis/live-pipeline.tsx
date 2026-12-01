"use client"

// Remediation Pipeline view — run header (spend + wall-clock SLA meters),
// deterministic 5-stage execution graph with legend, remediation matrix
// (per-finding attempt cards), event-sourced terminal with level filters,
// stick-to-bottom + jump-to-latest, throughput sparkline, streaming caret,
// report-ready dispatch panel.
import { useEffect, useMemo, useRef, useState } from "react"
import { AnimatePresence, motion } from "framer-motion"
import {
  ArrowDownToLine,
  BadgeCheck,
  CircleDot,
  Download,
  FileCode2,
  FileText,
  FlaskConical,
  GitBranch,
  Loader2,
  Printer,
  Terminal as TerminalIcon,
} from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { useToast } from "@/hooks/use-toast"
import { fetchPrPayload, fetchReport, printReportHtml } from "./api"
import { AnimatedNumber, EASE_OUT, PulseDot, Reveal, Sparkline } from "./animated"
import { MicroBadge, PanelHeader, STAGES, StatusDot, formatCost, formatDuration, relativeTime, stageProgress, stageState } from "./bits"
import type { RunDetail, SocketEvent } from "./types"

const LEVEL_STYLES: Record<string, string> = {
  info: "text-zinc-300",
  success: "text-emerald-300",
  warn: "text-amber-300",
  error: "text-red-300",
}

const LEVEL_GLYPH: Record<string, string> = {
  info: "text-zinc-500",
  success: "text-emerald-400",
  warn: "text-amber-400",
  error: "text-red-400",
}

const LEVEL_FILTERS = ["all", "info", "success", "warn", "error"] as const
type LevelFilter = (typeof LEVEL_FILTERS)[number]

const LEVEL_CHIP_ACTIVE: Record<LevelFilter, string> = {
  all: "border-cyan-500/40 bg-cyan-500/10 text-cyan-400",
  info: "border-zinc-700 bg-zinc-900 text-zinc-200",
  success: "border-emerald-500/40 bg-emerald-500/10 text-emerald-400",
  warn: "border-amber-500/40 bg-amber-500/10 text-amber-400",
  error: "border-red-500/40 bg-red-500/10 text-red-400",
}

const TYPE_ICONS: Record<string, string> = {
  RUN_STARTED: "›",
  REPO_RESOLVED: "✔",
  REPO_RESOLVE_FAILED: "✖",
  STAGE_STARTED: "›",
  SCAN_COMPLETE: "✔",
  DRIVER_DONE: "·",
  TRIAGE_COMPLETE: "✔",
  TRIAGE_SUPPRESSED: "−",
  SEVERITY_ADJUSTED: "↑",
  CRITICAL_ALERT: "!!",
  LLM_DEGRADED: "!",
  MODE_GATE: "›",
  ESCALATION_CREATED: "⚑",
  PATCH_DRAFTING: "…",
  PATCH_DRAFTED: "+",
  SANDBOX_VERIFY: "✔",
  BUDGET_BREACH: "$",
  PR_PREPARED: "✔",
  REPORT_READY: "✔",
  RUN_COMPLETED: "■",
  RUN_FAILED: "✖",
}

export function LivePipeline({ detail, socketFeed }: { detail: RunDetail | null; socketFeed: SocketEvent[] }) {
  const { toast } = useToast()
  const run = detail?.run
  const events = useMemo(() => {
    const liveFeed = detail ? socketFeed.filter((e) => e.runId === detail.run.id) : socketFeed
    if (!detail) return liveFeed
    const seenSeq = new Set(liveFeed.map((e) => e.seq))
    const merged = [...liveFeed, ...detail.events.filter((e) => !seenSeq.has(e.seq))]
    return merged.sort((a, b) => a.seq - b.seq).slice(-250)
  }, [detail, socketFeed])
  const feedRef = useRef<HTMLDivElement>(null)
  const eventsRef = useRef(events)
  // keep the latest events snapshot available to the interval sampler — synced in
  // an effect, never during render (react-hooks/refs contract); this very effect
  // runs before the sampler below on every commit
  useEffect(() => {
    eventsRef.current = events
  }, [events])
  const lastLenRef = useRef(0)
  const [reportBusy, setReportBusy] = useState<string | null>(null)
  const [pr, setPr] = useState<{ title: string; body: string } | null>(null)
  const [prOpen, setPrOpen] = useState(false)

  // level filter, stick-to-bottom, live throughput sampling
  const [levelFilter, setLevelFilter] = useState<LevelFilter>("all")
  const [stick, setStick] = useState(true)
  const [throughput, setThroughput] = useState<number[]>([])

  const filteredEvents = useMemo(
    () => (levelFilter === "all" ? events : events.filter((e) => e.level === levelFilter)),
    [events, levelFilter],
  )

  const levelCounts = useMemo(() => {
    const counts: Record<string, number> = { all: events.length, info: 0, success: 0, warn: 0, error: 0 }
    for (const e of events) counts[e.level] = (counts[e.level] ?? 0) + 1
    return counts
  }, [events])

  // sample event arrivals into a rolling per-2s series
  useEffect(() => {
    const id = setInterval(() => {
      const n = eventsRef.current.length
      setThroughput((p) => [...p.slice(-29), Math.max(0, n - lastLenRef.current)])
      lastLenRef.current = n
    }, 2000)
    return () => clearInterval(id)
  }, [])

  // follow the tail only while the operator is parked at the bottom
  useEffect(() => {
    const el = feedRef.current
    if (el && stick) el.scrollTop = el.scrollHeight
  }, [filteredEvents.length, stick, levelFilter])

  const onScroll = () => {
    const el = feedRef.current
    if (!el) return
    setStick(el.scrollHeight - el.scrollTop - el.clientHeight < 48)
  }

  const jumpToLatest = () => {
    const el = feedRef.current
    if (el) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" })
      setStick(true)
    }
  }

  if (!run) {
    return (
      <div className="gh-blankslate h-full min-h-[420px] p-8">
        <Reveal y={8}>
          <TerminalIcon className="mx-auto h-6 w-6 text-zinc-400" />
        </Reveal>
        <Reveal delay={0.08} y={8}>
          <p className="mt-2 text-sm font-semibold text-zinc-400">No run selected</p>
          <p className="mx-auto mt-1.5 max-w-sm text-sm leading-relaxed text-zinc-500">
            Trigger a run — the execution graph, remediation matrix and terminal stream here in real time.
          </p>
        </Reveal>
      </div>
    )
  }

  const active = !["COMPLETED", "FAILED"].includes(run.status)
  const verified = detail?.findings.filter((f) => f.status === "VERIFIED" || f.status === "HUMAN_APPROVED").length ?? 0
  const escalated = detail?.escalations.length ?? 0
  const suppressed = detail?.findings.filter((f) => f.suppressed).length ?? 0
  const llmCalls = detail?.llmCalls ?? []
  const costCeiling = 0.75
  const wallCeilingMs = 15 * 60000
  const costPct = Math.min(100, (run.costUsd / costCeiling) * 100)
  const wallPct = run.wallClockMs != null ? Math.min(100, (run.wallClockMs / wallCeilingMs) * 100) : 0
  const remediationCards = (detail?.findings ?? []).filter((f) => f.attempts.length > 0).slice(0, 4)

  const download = async (format: "md" | "html") => {
    setReportBusy(format)
    try {
      const text = await fetchReport(run.id, format)
      const blob = new Blob([text], { type: format === "md" ? "text/markdown" : "text/html" })
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = `aegis-report-${run.repoName}-${run.commitSha ?? "head"}.${format}`
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      // a missing/failed report previously bubbled as an unhandled rejection
      toast({ title: "Export failed", description: "The report could not be fetched — is this run finished?", variant: "destructive" })
    } finally {
      setReportBusy(null)
    }
  }

  const exportPdf = async () => {
    setReportBusy("pdf")
    try {
      const html = await fetchReport(run.id, "html")
      printReportHtml(html)
    } catch {
      toast({ title: "PDF export failed", description: "The report could not be fetched — is this run finished?", variant: "destructive" })
    } finally {
      setReportBusy(null)
    }
  }

  const openPr = async () => {
    try {
      const payload = await fetchPrPayload(run.id)
      if (payload) {
        setPr(payload)
        setPrOpen(true)
      } else {
        toast({ title: "No PR payload", description: "This run has no staged pull request (report-only mode, or nothing verified)." })
      }
    } catch {
      toast({ title: "PR payload unavailable", description: "The staged PR could not be fetched — try again shortly.", variant: "destructive" })
    }
  }

  return (
    <div className="space-y-4">
      {/* run header — identity, mode, live meters */}
      <Reveal>
        <div className="gh-box overflow-hidden">
          <PanelHeader
            icon={GitBranch}
            title={
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-sm font-semibold text-zinc-200">RUN #AEGIS-{run.id.slice(-4).toUpperCase()}</span>
                <span className="font-mono text-xs text-zinc-500">
                  {run.repoName} @ {run.commitSha?.slice(0, 7) ?? "resolving…"}
                </span>
                <MicroBadge variant={run.mode === "AUTO_FIX" ? "warn" : "telemetry"}>
                  {run.mode === "AUTO_FIX" ? "Auto-Fix + Sandbox Gate" : "Report-Only"}
                </MicroBadge>
                <MicroBadge variant={run.engineMode === "FALLBACK_HEURISTIC" ? "neutral" : "agent"}>
                  {run.engineMode === "FALLBACK_HEURISTIC" ? "Heuristic Engine" : `LLM · ${run.llmModel ?? (run.engineMode === "ZAI" ? "glm-4-plus" : "groq")}`}
                </MicroBadge>
                {active && (
                  <MicroBadge variant="telemetry">
                    <StatusDotPulse tone="telemetry" />
                    {/* stage-in-flight indicator; hidden while between stages */}
                    {(() => {
                      const activeIdx = STAGES.findIndex((_, i) => stageState(run.status, i, run.failedStage) === "active")
                      return activeIdx >= 0 ? `Stage 0${activeIdx + 1} / 05` : "transitioning…"
                    })()}
                  </MicroBadge>
                )}
              </span>
            }
            right={
              active ? (
                <span className="flex items-center gap-1.5 text-xs text-cyan-400">
                  <PulseDot tone="telemetry" />
                  {run.status.toLowerCase()}
                </span>
              ) : (
                <MicroBadge variant={run.status === "COMPLETED" ? "pass" : "crit"}>{run.status.toLowerCase()}</MicroBadge>
              )
            }
          />
          {/* live meters */}
          <div className="grid gap-3 px-4 py-3 sm:grid-cols-2 lg:grid-cols-4">
            <Meter
              label="LLM + Sandbox Spend"
              value={formatCost(run.costUsd)}
              sub={`$${costCeiling.toFixed(2)} ceiling`}
              pct={costPct}
              tone="cyan"
            />
            <Meter
              label="Wall-Clock SLA"
              value={active ? "…" : formatDuration(run.wallClockMs)}
              sub="15m ceiling"
              pct={wallPct}
              tone="emerald"
            />
            <Meter
              label="Findings / Verified"
              value={`${detail?.findings.length ?? 0} / ${verified}`}
              sub={`${escalated} escalated · ${suppressed} suppressed`}
              pct={detail?.findings.length ? (verified / detail.findings.length) * 100 : 0}
              tone="violet"
            />
            <div className="rounded-md border border-zinc-800 bg-[var(--canvas)] px-3 py-2">
              <div className="text-xs text-zinc-500">Files / LOC scanned</div>
              <div className="mt-0.5 text-base font-semibold tabular-nums text-zinc-200">
                <AnimatedNumber value={run.filesScanned} /> <span className="text-zinc-500">/</span>{" "}
                <AnimatedNumber value={run.locScanned} />
              </div>
              <div className="mt-0.5 text-xs text-zinc-500">shallow clone · pinned commit</div>
            </div>
          </div>
        </div>
      </Reveal>

      {/* deterministic execution graph */}
      <Reveal delay={0.06} y={8}>
        <div className="gh-box overflow-hidden">
          <PanelHeader
            icon={FlaskConical}
            title="Deterministic Execution Graph"
            right={
              <span className="flex items-center gap-2.5 text-xs text-zinc-500">
                <span className="flex items-center gap-1"><StatusDotPulse tone="telemetry" /> pass gate</span>
                <span className="flex items-center gap-1"><StatusDotPulse tone="agent" /> active compute</span>
                <span className="flex items-center gap-1"><StatusDot tone="idle" /> queued</span>
              </span>
            }
          />
          <div className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-3 lg:grid-cols-5">
            {STAGES.map((stage, i) => {
              const state = stageState(run.status, i, run.failedStage)
              const pct = stageProgress(run.status, i, run.failedStage)
              const statusLabel = state === "done" ? "done" : state === "active" ? "in flight" : "queued"
              return (
                <Tooltip key={stage.key}>
                  <TooltipTrigger asChild>
                    <div
                      className={cn(
                        "cursor-default rounded-md border border-zinc-800 px-3 py-2.5 transition-colors",
                        state === "active" && "border-amber-500/60 bg-amber-500/5",
                        state === "idle" && "opacity-70",
                      )}
                    >
                      <div className="flex items-center gap-1.5">
                        <stage.icon className={cn("h-3.5 w-3.5", state === "active" ? "text-amber-400" : state === "done" ? "text-zinc-400" : "text-zinc-600")} />
                        <span className="text-xs text-zinc-500">Stage 0{i + 1}</span>
                        {state === "done" && <BadgeCheck className="ml-auto h-3.5 w-3.5 text-emerald-400" />}
                        {state === "active" && <StatusDot tone="warn" pulse className="ml-auto" />}
                      </div>
                      <div className={cn("mt-1 text-xs font-medium leading-tight", state === "idle" ? "text-zinc-500" : "text-zinc-200")}>
                        {stage.label}
                      </div>
                      <div className="mt-0.5 text-xs text-zinc-500">{statusLabel}</div>
                      <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-zinc-800">
                        <motion.div
                          initial={{ width: 0 }}
                          animate={{ width: `${pct}%` }}
                          transition={{ duration: 0.25, delay: 0.1 + i * 0.06, ease: EASE_OUT }}
                          className={cn(
                            "h-full rounded-full",
                            state === "done" && "bg-emerald-500",
                            state === "active" && "bg-amber-400",
                            state === "idle" && "bg-zinc-800",
                          )}
                        />
                      </div>
                    </div>
                  </TooltipTrigger>
                  <TooltipContent
                    side="bottom"
                    className="max-w-[230px] border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs leading-snug text-zinc-300 [&>svg]:hidden"
                  >
                    <span className={cn("font-semibold", state === "active" ? "text-amber-400" : state === "done" ? "text-zinc-200" : "text-zinc-500")}>
                      {stage.label}
                    </span>
                    <span className="text-zinc-500"> · {statusLabel}</span>
                    <span className="block text-zinc-400">{stage.hint}</span>
                  </TooltipContent>
                </Tooltip>
              )
            })}
          </div>
        </div>
      </Reveal>

      {/* remediation matrix — per-finding attempt envelopes */}
      {remediationCards.length > 0 && (
        <Reveal delay={0.1} y={8}>
          <div className="gh-box overflow-hidden">
            <PanelHeader
              icon={FlaskConical}
              title="Remediation Matrix"
              right={
                <span className="flex items-center gap-2">
                  <MicroBadge variant="pass">{verified} verified clean</MicroBadge>
                  {active && <MicroBadge variant="telemetry">synthesizing</MicroBadge>}
                </span>
              }
            />
            <div className="grid gap-2 p-3 xl:grid-cols-2">
              {remediationCards.map((f) => {
                const lastAttempt = f.attempts[f.attempts.length - 1]
                const verifiedAttempt = f.attempts.find((a) => a.verified)
                const envelope = f.attempts.filter((a) => a.verified).length
                return (
                  <div
                    key={f.id}
                    className={cn(
                      "rounded-md border bg-[var(--canvas)] p-3",
                      verifiedAttempt ? "border-emerald-500/40" : f.status === "PATCHING" ? "border-violet-500/40" : "border-zinc-800",
                    )}
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <MicroBadge variant={f.severity === "CRITICAL" ? "crit" : f.severity === "HIGH" ? "warn" : "telemetry"}>{f.severity}</MicroBadge>
                      <span className="min-w-0 truncate text-sm font-medium text-zinc-200">{f.title}</span>
                      <span className="ml-auto font-mono text-xs text-zinc-500">{f.ruleId}</span>
                    </div>
                    <div className="mt-1.5 truncate font-mono text-xs text-zinc-500">
                      {f.filePath}:{f.line} · {f.tools.join(" + ")}
                    </div>
                    {/* attempt chips */}
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {f.attempts.map((a) => (
                        <span
                          key={a.id}
                          title={a.failureContext ?? a.result}
                          className={cn(
                            "gh-label px-2! py-0! text-xs!",
                            a.verified
                              ? "gh-label-success"
                              : a.result === "ABORTED_BUDGET"
                                ? "gh-label-neutral"
                                : "gh-label-danger",
                          )}
                        >
                          att {a.attemptNo}: {a.result === "PASSED" ? "PASSED" : a.result === "ABORTED_BUDGET" ? "BUDGET" : a.result.replace("FAILED_", "FAIL ")}
                        </span>
                      ))}
                    </div>
                    {/* verification envelope bar */}
                    <div className="mt-2 flex items-center gap-2">
                      <div className="h-1 flex-1 overflow-hidden rounded-full bg-zinc-800">
                        <motion.div
                          initial={{ width: 0 }}
                          animate={{ width: `${verifiedAttempt ? 100 : envelope > 0 ? (envelope / f.attempts.length) * 100 : 12}%` }}
                          transition={{ duration: 0.25, ease: EASE_OUT }}
                          className={cn("h-full rounded-full", verifiedAttempt ? "bg-emerald-500" : "bg-violet-500")}
                        />
                      </div>
                      <span className="text-xs text-zinc-500">
                        {verifiedAttempt
                          ? `pytest ✓ · re-scan clean${f.attempts.length > 1 ? ` · ${f.attempts.length} attempts` : ""}`
                          : lastAttempt
                            ? `${lastAttempt.strategy.toLowerCase()} · attempt ${lastAttempt.attemptNo}`
                            : "drafting"}
                      </span>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </Reveal>
      )}

      {/* event-sourced terminal */}
      <Reveal delay={0.14} y={8}>
        <div className="gh-box relative flex flex-col overflow-hidden">
          <PanelHeader
            icon={TerminalIcon}
            title="Event-Sourced Run Log"
            right={
              <>
                <MicroBadge variant={active ? "warn" : "neutral"}>
                  {active ? "streaming" : "sealed"} · <AnimatedNumber value={events.length} /> events
                </MicroBadge>
                <span className="hidden text-xs text-zinc-500 sm:inline">log stream #{run.id.slice(-8)}</span>
              </>
            }
          />

          {/* level filter rail + throughput sparkline */}
          <div className="flex flex-wrap items-center gap-1.5 border-b border-zinc-800 px-3 py-1.5">
            {LEVEL_FILTERS.map((l) => {
              const isActive = levelFilter === l
              return (
                <button
                  key={l}
                  type="button"
                  onClick={() => setLevelFilter(l)}
                  aria-pressed={isActive}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border border-zinc-800 px-2 py-0.5 text-xs font-medium transition-colors",
                    isActive
                      ? LEVEL_CHIP_ACTIVE[l]
                      : "text-zinc-500 hover:border-zinc-700 hover:text-zinc-300",
                  )}
                >
                  {l}
                  <span className="tabular-nums opacity-70">{levelCounts[l] ?? 0}</span>
                </button>
              )
            })}
            <span className="ml-auto flex items-center gap-1.5 text-xs text-zinc-500" title="event arrivals per 2s window">
              <Sparkline data={throughput.length > 1 ? throughput : [0, 0]} width={54} height={16} stroke="#8ecd5f" animateDraw={false} />
              ev/2s
            </span>
          </div>

          <div
            ref={feedRef}
            onScroll={onScroll}
            className="aegis-feed max-h-[420px] min-h-[220px] flex-1 overflow-y-auto p-3 font-mono text-xs leading-relaxed"
          >
            {filteredEvents.length === 0 && (
              <div className="flex items-center justify-center gap-2 py-6 text-zinc-500">
                {active && <PulseDot tone="telemetry" className="h-1.5 w-1.5" />}
                {levelFilter === "all" ? "awaiting first event…" : `no ${levelFilter} events in this run`}
              </div>
            )}
            {filteredEvents.map((e) => (
              <motion.div
                key={`${e.seq}-${e.ts}`}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2, ease: EASE_OUT }}
                title={new Date(e.ts).toISOString()}
                className={cn(
                  "flex gap-2 px-1 py-[2px] transition-colors hover:bg-zinc-900",
                  e.level === "error" && "bg-red-500/10",
                  e.type === "CRITICAL_ALERT" && "border-l-2 border-red-500",
                )}
              >
                <span className="w-10 shrink-0 select-none text-right tabular-nums text-zinc-600">{e.seq}</span>
                <span className="w-14 shrink-0 select-none whitespace-nowrap text-zinc-600">{relativeTime(e.ts)}</span>
                <span className={cn("w-4 shrink-0 select-none", LEVEL_GLYPH[e.level] ?? "text-zinc-600")}>
                  {TYPE_ICONS[e.type] ?? "·"}
                </span>
                <span
                  className={cn(
                    "min-w-0 break-words",
                    e.type === "CRITICAL_ALERT" ? "text-red-400" : LEVEL_STYLES[e.level] ?? "text-zinc-300",
                  )}
                >
                  {e.message ?? e.type}
                  {e.type === "LLM_DEGRADED" && <span className="text-zinc-500"> (self-hosted model option engaged)</span>}
                </span>
              </motion.div>
            ))}

            {/* streaming caret — the terminal's heartbeat while a run is live */}
            {active && filteredEvents.length > 0 && (
              <div className="flex gap-2 px-1 py-[2px] text-zinc-500">
                <span className="w-10 shrink-0 select-none" />
                <span className="w-14 shrink-0 select-none" />
                <span className="w-4 shrink-0 select-none" />
                <span className="aegis-caret" />
              </div>
            )}
          </div>

          {/* jump-to-latest */}
          <AnimatePresence>
            {!stick && filteredEvents.length > 0 && (
              <motion.button
                type="button"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 8 }}
                transition={{ duration: 0.2, ease: EASE_OUT }}
                onClick={jumpToLatest}
                className="gh-btn gh-btn-sm absolute bottom-3 right-3 z-10"
              >
                <ArrowDownToLine className="h-3.5 w-3.5" />
                Jump to latest
              </motion.button>
            )}
          </AnimatePresence>
        </div>
      </Reveal>

      {/* LLM telemetry */}
      {llmCalls.length > 0 && (
        <Reveal delay={0.18} y={8}>
          <div className="gh-box grid grid-cols-2 gap-2 p-3 sm:grid-cols-4">
            <Metric label="LLM calls" numeric={llmCalls.length} />
            <Metric label="degraded" numeric={llmCalls.filter((c) => c.degraded).length} accent="amber" />
            <Metric
              label="tokens (in/out)"
              value={`${llmCalls.reduce((a, c) => a + c.promptTokens, 0)}/${llmCalls.reduce((a, c) => a + c.completionTokens, 0)}`}
            />
            <Metric
              label="avg latency"
              value={formatDuration(llmCalls.length ? llmCalls.reduce((a, c) => a + c.latencyMs, 0) / llmCalls.length : 0)}
            />
          </div>
        </Reveal>
      )}

      {/* report dispatch panel */}
      {run.hasReport && (
        <Reveal delay={0.2} y={8}>
          <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <FileText className="h-4 w-4 text-emerald-400" />
              <span className="text-sm font-semibold text-zinc-200">Report dispatch ready</span>
              <span className="text-xs text-zinc-500">
                Markdown · HTML · PDF {run.hasPr && "· staged pull request"} — partial reports are always delivered
              </span>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                className="gh-btn gh-btn-sm"
                onClick={() => download("md")}
                disabled={reportBusy === "md"}
              >
                {reportBusy === "md" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                .md
              </button>
              <button
                type="button"
                className="gh-btn gh-btn-sm"
                onClick={() => download("html")}
                disabled={reportBusy === "html"}
              >
                {reportBusy === "html" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileCode2 className="h-3.5 w-3.5" />}
                .html
              </button>
              <button
                type="button"
                className="gh-btn gh-btn-sm"
                onClick={exportPdf}
                disabled={reportBusy === "pdf"}
              >
                {reportBusy === "pdf" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Printer className="h-3.5 w-3.5" />}
                PDF
              </button>
              {run.hasPr && (
                <button
                  type="button"
                  className="gh-btn gh-btn-primary gh-btn-sm"
                  onClick={openPr}
                >
                  <GitBranch className="h-3.5 w-3.5" />
                  View staged PR
                </button>
              )}
            </div>
            {run.error && (
              <div className="mt-2 flex items-center gap-2 text-xs text-red-400">
                <CircleDot className="h-3.5 w-3.5" />
                {run.error}
              </div>
            )}
          </div>
        </Reveal>
      )}

      {/* staged PR preview */}
      <Dialog open={prOpen && pr !== null} onOpenChange={setPrOpen}>
        <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-2xl">
          <DialogHeader className="border-b border-zinc-800 px-4 py-3 text-left">
            <DialogTitle className="flex items-center gap-2 text-sm font-semibold">
              <GitBranch className="h-4 w-4 shrink-0 text-zinc-400" />
              <span className="truncate">{pr?.title}</span>
            </DialogTitle>
            <DialogDescription className="sr-only">Staged pull request payload for this run.</DialogDescription>
          </DialogHeader>
          <ScrollArea className="h-[60vh] px-4">
            <pre className="whitespace-pre-wrap py-3 font-mono text-xs leading-relaxed text-zinc-300">{pr?.body}</pre>
          </ScrollArea>
          <div className="flex flex-wrap items-center gap-2 border-t border-zinc-800 px-4 py-2.5">
            <button
              type="button"
              className="gh-btn gh-btn-sm"
              onClick={() => pr && navigator.clipboard?.writeText(pr.body)}
            >
              Copy PR body
            </button>
            <span className="text-xs text-zinc-500">AEGIS never merges — pushes to a remediation branch only.</span>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/* ---------- local primitives ---------- */

function StatusDotPulse({ tone }: { tone: "telemetry" | "agent" | "idle" }) {
  return (
    <span
      className={cn(
        "inline-block h-1.5 w-1.5 rounded-full",
        tone === "telemetry" ? "bg-cyan-400" : tone === "agent" ? "bg-violet-400" : "bg-zinc-600",
      )}
    />
  )
}

function Meter({
  label,
  value,
  sub,
  pct,
  tone,
}: {
  label: string
  value: string
  sub: string
  pct: number
  tone: "cyan" | "emerald" | "violet"
}) {
  return (
    <div className="rounded-md border border-zinc-800 bg-[var(--canvas)] px-3 py-2">
      <div className="text-xs text-zinc-500">{label}</div>
      <div className="mt-0.5 text-base font-semibold tabular-nums text-zinc-200">{value}</div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-zinc-800">
        <motion.div
          initial={{ width: 0 }}
          animate={{ width: `${Math.max(2, Math.min(100, pct))}%` }}
          transition={{ duration: 0.25, ease: EASE_OUT }}
          className={cn(
            "h-full rounded-full",
            tone === "cyan" ? "bg-cyan-500" : tone === "emerald" ? "bg-emerald-500" : "bg-violet-500",
          )}
        />
      </div>
      <div className="mt-0.5 text-xs text-zinc-500">{sub}</div>
    </div>
  )
}

function Metric({
  label,
  value,
  numeric,
  format,
  accent,
}: {
  label: string
  value?: string
  numeric?: number
  format?: (n: number) => string
  accent?: "emerald" | "amber" | "zinc"
}) {
  return (
    <div className="rounded-md border border-zinc-800 bg-[var(--canvas)] px-3 py-2">
      <div className="text-xs text-zinc-500">{label}</div>
      <div
        className={cn(
          "mt-0.5 text-sm font-semibold tabular-nums",
          accent === "emerald" && "text-emerald-400",
          accent === "amber" && "text-amber-400",
          (!accent || accent === "zinc") && "text-zinc-200",
        )}
      >
        {numeric !== undefined ? <AnimatedNumber value={numeric} format={format} /> : value}
      </div>
    </div>
  )
}
