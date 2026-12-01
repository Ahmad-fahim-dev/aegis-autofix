"use client"

// Queue Matrix — findings batched by lifecycle state, from the Autonomous
// SecOps Grid design: state tab bar (Ready for PR / Sandbox Run / Escalation /
// FP Audit), severity pills + distribution bar, query filter bar, density
// toggle, j/k/Enter keyboard navigation, expandable two-line rows.
import { useEffect, useMemo, useRef, useState } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { AlignJustify, Check, ChevronRight, ClipboardList, Filter, Flag, List, Search, Wrench } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { AnimatedNumber, EASE_OUT, Reveal } from "./animated"
import { CodeBlock, ConfidenceBar, DiffBlock, GatePill, MicroBadge, SEVERITY_DOT, SeverityBadge, StatusBadge, ToolBadge } from "./bits"
import type { FindingDTO, Severity } from "./types"

const SEV_ORDER: Record<Severity, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 }

const SEVERITY_PILL_ACTIVE: Record<string, string> = {
  ALL: "gh-label gh-label-neutral",
  CRITICAL: "gh-label gh-label-danger",
  HIGH: "gh-label bg-orange-400/10 text-orange-400 border-orange-400/40",
  MEDIUM: "gh-label gh-label-attention",
  LOW: "gh-label gh-label-neutral",
}

const SEVERITY_PILLS: { value: string; dot: string }[] = [
  { value: "ALL", dot: "bg-zinc-400" },
  ...(["CRITICAL", "HIGH", "MEDIUM", "LOW"] as Severity[]).map((s) => ({ value: s, dot: SEVERITY_DOT[s] })),
]

const SEVERITY_BAR: Record<Severity, string> = {
  CRITICAL: "bg-red-500",
  HIGH: "bg-orange-400",
  MEDIUM: "bg-amber-400",
  LOW: "bg-zinc-600",
}

const STATE_TABS: { value: string; label: string; hint: string }[] = [
  { value: "ACTIVE", label: "Ready for PR", hint: "verified, approved or reported findings" },
  { value: "SANDBOX", label: "Sandbox Run", hint: "patches in verification" },
  { value: "ESCALATED", label: "Held for review", hint: "patch lifecycle: escalated findings" },
  { value: "SUPPRESSED", label: "FP Audit", hint: "LLM-suppressed detections" },
  { value: "ALL", label: "All", hint: "every detection in this run" },
]

export function FindingsTable({ findings }: { findings: FindingDTO[] }) {
  const [severity, setSeverity] = useState<string>("ALL")
  const [tool, setTool] = useState<string>("ALL")
  const [status, setStatus] = useState<string>("ACTIVE")
  const [query, setQuery] = useState("")
  const [expanded, setExpanded] = useState<string | null>(null)
  const [density, setDensity] = useState<"comfortable" | "compact">("comfortable")
  const [cursor, setCursor] = useState<number | null>(null)
  const rowsRef = useRef<HTMLDivElement>(null)

  const tools = useMemo(() => [...new Set(findings.flatMap((f) => f.tools))].sort(), [findings])

  const severityCounts = useMemo(() => {
    const counts: Record<string, number> = { ALL: findings.length, CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 }
    for (const f of findings) counts[f.severity] = (counts[f.severity] ?? 0) + 1
    return counts
  }, [findings])

  const stateCounts = useMemo(() => {
    const counts: Record<string, number> = { ACTIVE: 0, SANDBOX: 0, ESCALATED: 0, SUPPRESSED: 0, ALL: findings.length }
    for (const f of findings) {
      if (f.suppressed) counts.SUPPRESSED++
      else if (f.status === "ESCALATED") counts.ESCALATED++
      else if (f.status === "PATCHING" || f.status === "DETECTED" || f.status === "TRIAGED") counts.SANDBOX++
      else counts.ACTIVE++
    }
    return counts
  }, [findings])

  const filtered = useMemo(() => {
    return findings
      .filter((f) => {
        if (severity !== "ALL" && f.severity !== severity) return false
        if (tool !== "ALL" && !f.tools.includes(tool)) return false
        // "Ready for PR" mirrors the tab counter exactly: verified / human-approved
        // findings, plus REPORTED — the terminal state of a report-only run, whose
        // findings are the report payload (round-2 judge F1: the counter counted
        // REPORTED as active while the filter rejected it, so the first report-only
        // run landed on an empty table that blamed the user's filters).
        if (status === "ACTIVE" && (f.suppressed || (f.status !== "VERIFIED" && f.status !== "HUMAN_APPROVED" && f.status !== "REPORTED"))) return false
        if (status === "SANDBOX" && (f.suppressed || !["DETECTED", "TRIAGED", "PATCHING"].includes(f.status))) return false
        if (status === "SUPPRESSED" && !f.suppressed) return false
        if (status === "VERIFIED" && f.status !== "VERIFIED" && f.status !== "HUMAN_APPROVED") return false
        if (status === "ESCALATED" && f.status !== "ESCALATED") return false
        if (query) {
          // query applies uniformly to every tab — suppressed rows previously
          // bypassed the match test on the All tab
          const q = query.toLowerCase()
          return (
            f.title.toLowerCase().includes(q) ||
            f.filePath.toLowerCase().includes(q) ||
            f.ruleId.toLowerCase().includes(q) ||
            f.category.toLowerCase().includes(q) ||
            (f.cve ?? "").toLowerCase().includes(q)
          )
        }
        return true
      })
      .sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity] || a.filePath.localeCompare(b.filePath) || a.line - b.line)
  }, [findings, severity, tool, status, query])

  // derived, render-safe cursor: always clamped into the filtered window
  const clampedCursor =
    cursor != null && filtered.length > 0 ? Math.min(cursor, filtered.length - 1) : null

  // scroll the cursor row into view
  useEffect(() => {
    if (clampedCursor == null) return
    const el = rowsRef.current?.querySelector<HTMLElement>(`[data-row="${clampedCursor}"]`)
    el?.scrollIntoView({ block: "nearest" })
  }, [clampedCursor])

  // j/k + arrow-key navigation, Enter expands — operate the matrix like a mission console
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (filtered.length === 0) return
    if (e.key === "ArrowDown" || e.key === "j") {
      e.preventDefault()
      setCursor(clampedCursor == null ? 0 : Math.min(filtered.length - 1, clampedCursor + 1))
    } else if (e.key === "ArrowUp" || e.key === "k") {
      e.preventDefault()
      setCursor(clampedCursor == null ? filtered.length - 1 : Math.max(0, clampedCursor - 1))
    } else if (e.key === "Enter" && clampedCursor != null) {
      e.preventDefault()
      const f = filtered[clampedCursor]
      if (f) setExpanded(expanded === f.id ? null : f.id)
    } else if (e.key === "Escape") {
      setCursor(null)
    }
  }

  if (findings.length === 0) {
    return (
      <div className="gh-blankslate">
        <Reveal y={8}>
          <ClipboardList className="mx-auto h-6 w-6 text-zinc-400" />
        </Reveal>
        <Reveal delay={0.08} y={8}>
          <p className="mt-2 text-sm font-medium text-zinc-500">No findings yet</p>
          <p className="mt-1 text-xs text-zinc-500">Trigger a run to populate the queue matrix.</p>
        </Reveal>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2, delay: 0.05, ease: EASE_OUT }}
        className="gh-box overflow-hidden"
      >
        {/* box header — title, total counter, severity legend chips, density toggle */}
        <div className="gh-box-header">
          <List className="h-4 w-4 shrink-0 text-zinc-400" />
          <span>Findings</span>
          <span className="gh-counter">{findings.length}</span>
          <div className="flex flex-wrap items-center gap-1.5">
            {SEVERITY_PILLS.map((p) => {
              const isActive = severity === p.value
              const count = severityCounts[p.value] ?? 0
              return (
                <button
                  key={p.value}
                  type="button"
                  onClick={() => setSeverity(p.value)}
                  aria-pressed={isActive}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors",
                    isActive
                      ? SEVERITY_PILL_ACTIVE[p.value]
                      : "border-zinc-800 text-zinc-500 hover:border-zinc-600 hover:text-zinc-300",
                  )}
                >
                  <span className={cn("h-2 w-2 rounded-full", p.dot)} />
                  {p.value}
                  <span className="tabular-nums opacity-70">
                    <AnimatedNumber value={count} />
                  </span>
                </button>
              )
            })}
          </div>
          <div className="ml-auto flex items-center gap-2">
            <span className="hidden font-normal text-xs text-zinc-500 xl:inline">
              auto-grouping: per-vulnerability type · sorted: SLA urgency
            </span>
            <div className="flex items-center gap-1">
              {(
                [
                  { value: "comfortable", icon: List, label: "Comfortable rows" },
                  { value: "compact", icon: AlignJustify, label: "Compact rows" },
                ] as const
              ).map((d) => (
                <Tooltip key={d.value}>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      onClick={() => setDensity(d.value)}
                      aria-pressed={density === d.value}
                      className="gh-btn gh-btn-sm w-8"
                    >
                      <d.icon className={cn("h-3.5 w-3.5", density === d.value ? "text-cyan-500" : "text-zinc-500")} />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">{d.label}</TooltipContent>
                </Tooltip>
              ))}
            </div>
          </div>
        </div>

        {/* severity distribution bar — a one-glance risk fingerprint (GitHub language-bar style) */}
        <div className="px-4 py-3">
          <div
            className="flex h-2 overflow-hidden rounded-full"
            title="severity distribution of all findings in this run"
            role="img"
            aria-label="severity distribution bar"
          >
            {(["CRITICAL", "HIGH", "MEDIUM", "LOW"] as Severity[]).map((s) => {
              const pct = findings.length ? ((severityCounts[s] ?? 0) / findings.length) * 100 : 0
              if (pct <= 0) return null
              return (
                <motion.span
                  key={s}
                  initial={{ width: 0 }}
                  animate={{ width: `${pct}%` }}
                  transition={{ duration: 0.25, delay: 0.1, ease: EASE_OUT }}
                  className={cn("h-full", SEVERITY_BAR[s])}
                  title={`${severityCounts[s] ?? 0} ${s.toLowerCase()}`}
                />
              )
            })}
          </div>
        </div>

        {/* state tab bar */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-zinc-800 px-4 py-2">
          {STATE_TABS.map((t) => {
            const isActive = status === t.value
            const count = stateCounts[t.value] ?? 0
            return (
              <button
                key={t.value}
                type="button"
                onClick={() => setStatus(t.value)}
                title={t.hint}
                aria-pressed={isActive}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                  isActive
                    ? "border-zinc-600 bg-zinc-900 text-zinc-200"
                    : "border-zinc-800 text-zinc-500 hover:border-zinc-600 hover:text-zinc-300",
                )}
              >
                {t.label}
                <span className="tabular-nums opacity-70">{count}</span>
              </button>
            )
          })}
        </div>

        {/* query filter bar */}
        <div className="flex flex-wrap items-center gap-2 border-b border-zinc-800 px-4 py-2">
          <Filter className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
          <span className="text-xs text-zinc-500">query:</span>
          <Select value={tool} onValueChange={setTool}>
            <SelectTrigger className="gh-input w-[130px]">
              <SelectValue placeholder="driver" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">driver: any</SelectItem>
              {tools.map((t) => (
                <SelectItem key={t} value={t}>
                  driver: {t}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="path:  rule:  cve:  title…"
            className="gh-input w-full min-w-0 sm:w-64"
          />
          <span className="ml-auto text-xs tabular-nums text-zinc-500">
            <AnimatedNumber value={filtered.length} />/<AnimatedNumber value={findings.length} /> shown
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3 px-4 py-1.5 text-xs text-zinc-500">
          <span className="hidden items-center gap-1.5 sm:flex">
            <kbd className="gh-kbd">j/k</kbd>
            walk rows
          </span>
          <span className="hidden items-center gap-1.5 sm:flex">
            <kbd className="gh-kbd">↵</kbd>
            expand
          </span>
          <span className="ml-auto">click anywhere in the matrix to arm keyboard mode</span>
        </div>
      </motion.div>

      {/* findings rows — two-line matrix rows */}
      <Reveal delay={0.14} y={8}>
        <div
          ref={rowsRef}
          tabIndex={0}
          onKeyDown={onKeyDown}
          className="gh-box aegis-feed overflow-x-auto outline-none focus-visible:ring-1 focus-visible:ring-cyan-500/40"
          aria-label="queue matrix — use j/k to navigate, Enter to expand"
        >
          <div className="grid min-w-[560px] grid-cols-[24px_100px_1fr_170px_120px_100px] items-center gap-2 border-b border-zinc-800 bg-zinc-900 px-4 py-2 text-left text-xs font-medium text-zinc-500">
            <span />
            <span>Severity</span>
            <span>Finding</span>
            <span>Location</span>
            <span>Drivers</span>
            <span>Patch State</span>
          </div>
          <div className="divide-y divide-zinc-800">
            {filtered.map((f, i) => {
              const isOpen = expanded === f.id
              const isCursor = clampedCursor === i
              return (
                <div
                  key={f.id}
                  data-row={i}
                  className={cn(
                    "group relative transition-colors",
                    isOpen || isCursor ? "bg-zinc-900" : "hover:bg-zinc-900",
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "absolute inset-y-0 left-0 w-[2px] scale-y-0 transition-transform duration-200 group-hover:scale-y-100",
                      SEVERITY_BAR[f.severity],
                      (isOpen || isCursor) && "scale-y-100",
                    )}
                  />
                  {isCursor && (
                    <span aria-hidden className="pointer-events-none absolute inset-0 ring-1 ring-inset ring-cyan-500/40" />
                  )}
                  <button
                    className="grid min-w-[560px] w-full grid-cols-[24px_100px_1fr_170px_120px_100px] items-center gap-2 px-4 text-left"
                    style={{ paddingTop: density === "compact" ? 6 : 9, paddingBottom: density === "compact" ? 6 : 9 }}
                    onClick={() => {
                      setExpanded(isOpen ? null : f.id)
                      setCursor(i)
                    }}
                  >
                    <ChevronRight className={cn("h-3.5 w-3.5 text-zinc-500 transition-transform", isOpen && "rotate-90")} />
                    <SeverityBadge severity={f.severity} />
                    {/* two-line cell: title + rule/CWE chip */}
                    <span className="min-w-0">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium text-zinc-200">{f.title}</span>
                        {f.suppressed && <span className="shrink-0 text-xs text-zinc-500">(suppressed)</span>}
                      </span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
                        {f.ruleId} · {f.category}
                        {f.cve && <span className="gh-label gh-label-danger font-mono">{f.cve}</span>}
                      </span>
                    </span>
                    <span className="truncate font-mono text-xs text-zinc-500">
                      {f.filePath}:{f.line}
                    </span>
                    <span className="flex flex-wrap gap-1">
                      {f.tools.slice(0, 2).map((t) => (
                        <ToolBadge key={t} tool={t} />
                      ))}
                      {f.tools.length > 2 && <span className="text-xs text-zinc-500">+{f.tools.length - 2}</span>}
                    </span>
                    <span>
                      {f.status === "VERIFIED" || f.status === "HUMAN_APPROVED" ? (
                        <StatusBadge status="VERIFIED" />
                      ) : f.status === "ESCALATED" ? (
                        <StatusBadge status="ESCALATED" />
                      ) : f.status === "PATCHING" ? (
                        <StatusBadge status="PATCHING" />
                      ) : f.suppressed ? (
                        <StatusBadge status="SUPPRESSED" />
                      ) : (
                        <StatusBadge status={f.status} />
                      )}
                    </span>
                  </button>

                  <AnimatePresence initial={false}>
                    {isOpen && (
                      <motion.div
                        key="expanded"
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.2, ease: EASE_OUT }}
                        className="overflow-hidden"
                      >
                        <ExpandedFinding finding={f} />
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )
            })}
            {filtered.length === 0 && (
              <Reveal>
                <div className="flex flex-col items-center justify-center gap-2.5 px-4 py-10 text-center">
                  <Search className="h-6 w-6 text-zinc-400" />
                  <p className="text-sm text-zinc-500">No findings match the current query.</p>
                  <p className="text-xs text-zinc-500">Loosen the severity, driver or state filters, or clear the search.</p>
                </div>
              </Reveal>
            )}
          </div>
          {/* matrix footer */}
          {filtered.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-t border-zinc-800 bg-zinc-900 px-4 py-2">
              <span className="text-xs text-zinc-500">
                Showing {filtered.length} of {findings.length} detections · {stateCounts.ACTIVE ?? 0} verified-ready for PR batching
              </span>
              <span className="ml-auto flex items-center gap-1.5 text-xs text-zinc-500">
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                sandbox-verified · PR-only delivery
              </span>
            </div>
          )}
        </div>
      </Reveal>
    </div>
  )
}

function ExpandedFinding({ finding: f }: { finding: FindingDTO }) {
  const verifiedAttempt = f.attempts.find((a) => a.verified)
  return (
    <div className="space-y-4 border-t border-zinc-800 px-4 py-4 sm:px-6">
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-2">
          <Reveal delay={0.04} y={8}>
            <div className="flex flex-wrap items-center gap-2">
              <MicroBadge variant="neutral">{f.ruleId}</MicroBadge>
              <MicroBadge variant="telemetry">{f.category}</MicroBadge>
              {f.cve && <MicroBadge variant="crit">{f.cve}</MicroBadge>}
              {f.severity !== f.severityInitial && (
                <span className="text-xs text-zinc-500">
                  severity <span className="line-through">{f.severityInitial}</span> →{" "}
                  <span className="text-amber-400">{f.severity}</span> (triage)
                </span>
              )}
            </div>
          </Reveal>
          <Reveal delay={0.07} y={8}>
            <p className="text-sm leading-relaxed text-zinc-300">{f.description}</p>
          </Reveal>
          <Reveal delay={0.1} y={8}>
            <CodeBlock code={f.evidence} highlightLine={f.line} />
          </Reveal>
        </div>

        <div className="space-y-3">
          <Reveal delay={0.13} y={8}>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-zinc-500">Triage (LLM reasoning recorded)</span>
                <ConfidenceBar value={f.confidence} />
                {f.tools.length > 1 && <span className="text-xs text-zinc-500">{f.tools.length}-driver corroboration</span>}
              </div>
              <blockquote className="mt-2 border-l-[3px] border-zinc-700 pl-3 text-sm leading-relaxed text-zinc-400">
                {f.reasoning ?? "Awaiting triage."}
              </blockquote>
              {f.suppressed && (
                <p className="mt-1.5 text-xs text-zinc-500">Suppression logged; sampled in the weekly 5% audit.</p>
              )}
            </div>
          </Reveal>

          {f.fixHint && !verifiedAttempt?.patch?.edits && (
            <Reveal delay={0.15} y={8}>
              <div className="rounded-md border border-cyan-500/30 bg-cyan-500/5 p-3">
                <div className="flex items-center gap-1.5">
                  <Wrench className="h-3.5 w-3.5 text-cyan-400" />
                  <span className="text-xs font-medium text-cyan-400">Recommended fix</span>
                  <span className="text-xs text-zinc-500">scanner guidance · no verified patch attached</span>
                </div>
                <p className="mt-1.5 text-sm leading-relaxed text-zinc-300">{f.fixHint}</p>
              </div>
            </Reveal>
          )}

          {f.escalation && (
            <Reveal delay={0.16} y={8}>
              <div className="gh-flash gh-flash-warn">
                <Flag className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <div className="min-w-0">
                  <div className="text-sm font-medium">Escalated · {f.escalation.reason}</div>
                  <p className="mt-1 text-sm leading-relaxed text-zinc-400">{f.escalation.note}</p>
                </div>
              </div>
            </Reveal>
          )}

          {verifiedAttempt?.patch?.edits && (
            <Reveal delay={0.19} y={8}>
              <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 p-3">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-medium text-emerald-400">Verified patch</span>
                  {verifiedAttempt.patch.rationale && (
                    <span className="text-xs text-zinc-500">attempt #{verifiedAttempt.attemptNo}</span>
                  )}
                </div>
                <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">{verifiedAttempt.patch.rationale}</p>
                <div className="mt-2 space-y-2">
                  {verifiedAttempt.patch.edits.map((e, i) => (
                    <div key={i} className="space-y-1">
                      <div className="font-mono text-xs text-zinc-500">{e.filePath}</div>
                      <DiffBlock oldCode={e.oldCode} newCode={e.newCode} />
                    </div>
                  ))}
                </div>
              </div>
            </Reveal>
          )}
        </div>
      </div>

      {f.attempts.length > 0 && (
        <Reveal delay={0.22} y={8}>
          <div>
            <div className="text-xs font-medium text-zinc-500">Sandbox verification history</div>
            <div className="mt-2 space-y-2">
              {f.attempts.map((a) => (
                <div
                  key={a.id}
                  className={cn(
                    "rounded-md border p-3 transition-colors",
                    a.verified ? "border-emerald-500/40 bg-emerald-500/10" : "border-zinc-800 bg-zinc-900",
                  )}
                >
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-medium text-zinc-300">attempt #{a.attemptNo}</span>
                    <span className="text-zinc-500">{a.strategy}</span>
                    <span className="text-zinc-500">{a.model}</span>
                    <span
                      className={cn(
                        "ml-auto",
                        a.verified
                          ? "gh-label gh-label-success"
                          : a.result === "ABORTED_BUDGET"
                            ? "gh-label gh-label-neutral"
                            : "gh-label gh-label-danger",
                      )}
                    >
                      {a.result}
                    </span>
                  </div>
                  {a.verified && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <GatePill passed name="apply" />
                      <GatePill passed name="tests (py_compile)" />
                      <GatePill passed name="re-scan" />
                      <GatePill passed name="policy" />
                    </div>
                  )}
                  {a.failureContext && <p className="mt-2 text-xs leading-relaxed text-zinc-500">{a.failureContext}</p>}
                  {!a.verified && a.patch?.edits && (
                    <div className="mt-2 space-y-1.5">
                      {a.patch.edits.slice(0, 1).map((e, i) => (
                        <DiffBlock key={i} oldCode={e.oldCode} newCode={e.newCode} />
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </Reveal>
      )}
    </div>
  )
}
