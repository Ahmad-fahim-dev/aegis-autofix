"use client"

// Execution Logs — event-sourced execution stream from the Autonomous
// SecOps Grid design: run selector + event counter, stream metadata strip,
// level filter pills, mono seq/time/level log rows, stick-to-bottom with
// jump-to-latest.
import { useEffect, useMemo, useRef, useState } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { ArrowDownToLine, CircleDot, Terminal as TerminalIcon } from "lucide-react"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { cn } from "@/lib/utils"
import { useRunDetail } from "./api"
import { AnimatedNumber, EASE_OUT, PulseDot, Reveal } from "./animated"
import { MicroBadge, PanelHeader, StatusDot, formatDuration, relativeTime } from "./bits"
import type { RunSummary, SocketEvent } from "./types"

const LEVEL_STYLES: Record<string, string> = {
  info: "text-zinc-300",
  success: "text-emerald-400",
  warn: "text-amber-400",
  error: "text-red-400",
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

export function ExecutionLogs({
  runs,
  activeRunId,
  onSelectRun,
  socketFeed,
}: {
  runs: RunSummary[]
  activeRunId: string | null
  onSelectRun: (id: string) => void
  socketFeed?: SocketEvent[]
}) {
  const { data: detail } = useRunDetail(activeRunId)
  const [levelFilter, setLevelFilter] = useState<LevelFilter>("all")
  const [stick, setStick] = useState(true)
  const feedRef = useRef<HTMLDivElement>(null)

  const events = useMemo(() => {
    const liveFeed = detail ? (socketFeed ?? []).filter((e) => e.runId === detail.run.id) : (socketFeed ?? [])
    if (!detail) return liveFeed
    const seenSeq = new Set(liveFeed.map((e) => e.seq))
    const merged = [...liveFeed, ...detail.events.filter((e) => !seenSeq.has(e.seq))]
    return merged.sort((a, b) => a.seq - b.seq)
  }, [detail, socketFeed])

  const filteredEvents = useMemo(
    () => (levelFilter === "all" ? events : events.filter((e) => e.level === levelFilter)),
    [events, levelFilter],
  )

  const levelCounts = useMemo(() => {
    const counts: Record<string, number> = { all: events.length, info: 0, success: 0, warn: 0, error: 0 }
    for (const e of events) counts[e.level] = (counts[e.level] ?? 0) + 1
    return counts
  }, [events])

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

  const run = detail?.run
  const active = run ? !["COMPLETED", "FAILED"].includes(run.status) : false

  return (
    <div className="space-y-4">
      {/* run selector + event counter */}
      <Reveal>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={activeRunId ?? ""} onValueChange={onSelectRun}>
            <SelectTrigger size="sm" className="w-full max-w-[280px]">
              <SelectValue placeholder="select a run" />
            </SelectTrigger>
            <SelectContent>
              {runs.map((r) => {
                const isRunning = !["COMPLETED", "FAILED"].includes(r.status)
                return (
                  <SelectItem key={r.id} value={r.id}>
                    <span className="flex items-center gap-2">
                      <StatusDot
                        tone={r.status === "COMPLETED" ? "pass" : r.status === "FAILED" ? "crit" : "warn"}
                        pulse={isRunning}
                      />
                      <span className="truncate text-sm">{r.repoName}</span>
                      <span className="ml-auto shrink-0 text-xs text-zinc-500">
                        #{r.id.slice(-6)} · {r.counts.events} events · {relativeTime(r.startedAt)}
                      </span>
                    </span>
                  </SelectItem>
                )
              })}
            </SelectContent>
          </Select>
          <span className="flex items-center gap-1.5">
            <span className="gh-counter">
              <AnimatedNumber value={events.length} />
            </span>
            <span className="text-xs text-zinc-500">events</span>
          </span>
        </div>
      </Reveal>

      {/* stream metadata strip */}
      {run && (
        <Reveal delay={0.06}>
          <div className="flex flex-wrap gap-2">
            <StatCell label="repo" value={run.repoName} />
            <StatCell label="commit" value={run.commitSha?.slice(0, 7) ?? "—"} mono />
            <StatCell label="mode" value={run.mode === "AUTO_FIX" ? "auto-fix" : "report-only"} />
            <StatCell label="wall" value={formatDuration(run.wallClockMs)} />
          </div>
        </Reveal>
      )}

      {/* execution log */}
      <Reveal delay={0.04}>
        <div className="relative">
          <div className="gh-box overflow-hidden">
            <PanelHeader
              icon={TerminalIcon}
              title="Execution log"
              right={
                <MicroBadge variant={active ? "pass" : "neutral"}>
                  {active ? <PulseDot className="h-1.5 w-1.5" /> : <CircleDot className="h-3 w-3" />}
                  {active ? "live" : "sealed"}
                </MicroBadge>
              }
            />

            {/* level filters */}
            <div className="flex flex-wrap items-center gap-1.5 border-b border-zinc-800 px-4 py-2">
              {LEVEL_FILTERS.map((l) => {
                const isActive = levelFilter === l
                return (
                  <button
                    key={l}
                    type="button"
                    onClick={() => setLevelFilter(l)}
                    aria-pressed={isActive}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors",
                      isActive
                        ? LEVEL_CHIP_ACTIVE[l]
                        : "border-zinc-800 text-zinc-500 hover:border-zinc-600 hover:text-zinc-300",
                    )}
                  >
                    {l}
                    <span className="tabular-nums opacity-60">{levelCounts[l] ?? 0}</span>
                  </button>
                )
              })}
            </div>

            {/* log body */}
            <div
              ref={feedRef}
              onScroll={onScroll}
              className="aegis-feed max-h-[62vh] min-h-[380px] overflow-y-auto p-3 font-mono text-xs leading-5"
            >
              {filteredEvents.length === 0 ? (
                <div className="gh-blankslate flex min-h-[280px] flex-col items-center justify-center gap-2">
                  {active && <PulseDot tone="telemetry" className="h-1.5 w-1.5" />}
                  <TerminalIcon className="h-6 w-6 text-zinc-500" />
                  <p className="text-sm">
                    {events.length === 0 ? "No events yet" : `no ${levelFilter} events in this stream`}
                  </p>
                </div>
              ) : (
                <>
                  {filteredEvents.map((e) => (
                    <motion.div
                      key={`${e.seq}-${e.ts}`}
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.15, ease: EASE_OUT }}
                      className={cn(
                        "flex gap-2 px-1 py-0.5 transition-colors hover:bg-zinc-900",
                        e.level === "error" && "bg-red-500/10",
                        e.type === "CRITICAL_ALERT" && "border-l-2 border-red-500",
                      )}
                    >
                      <span className="w-10 shrink-0 select-none text-right tabular-nums text-zinc-600">{e.seq}</span>
                      <span className="w-14 shrink-0 select-none tabular-nums text-zinc-600">
                        {new Date(e.ts).toISOString().slice(11, 19)}
                      </span>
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
                      </span>
                    </motion.div>
                  ))}
                  {active && (
                    <div className="flex gap-2 px-1 py-0.5 text-zinc-500">
                      <span className="w-10 shrink-0" />
                      <span className="w-14 shrink-0" />
                      <span className="w-4 shrink-0" />
                      <span className="aegis-caret" />
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          <AnimatePresence>
            {!stick && filteredEvents.length > 0 && (
              <motion.button
                type="button"
                initial={{ opacity: 0, y: 8, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.95 }}
                transition={{ duration: 0.15, ease: EASE_OUT }}
                onClick={jumpToLatest}
                className="gh-btn gh-btn-sm absolute right-4 bottom-4 z-10"
              >
                <ArrowDownToLine className="h-3.5 w-3.5" />
                Jump to latest
              </motion.button>
            )}
          </AnimatePresence>
        </div>
      </Reveal>
    </div>
  )
}

function StatCell({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="rounded-md border border-zinc-800 px-3 py-2">
      <div className="text-xs text-zinc-500">{label}</div>
      <div className={cn("text-sm font-semibold tabular-nums text-zinc-200", mono && "font-mono")}>{value}</div>
    </div>
  )
}
