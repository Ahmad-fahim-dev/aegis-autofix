"use client"

// Triage & Escalation Workbench — human-in-the-loop clearance view from the
// Autonomous SecOps Grid design: incident-state header, metric chips, KPI
// tiles, awaiting-adjudication queue rows with SLA countdowns and sign-off actions.
import { useState } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { Check, ChevronDown, CircleCheck, CircleDot, CircleX, Clock, Loader2, ShieldAlert, ShieldCheck, Timer, Wrench, X } from "lucide-react"
import { cn } from "@/lib/utils"
import { EASE_OUT, PulseDot, Reveal } from "./animated"
import { useEscalations, useResolveEscalation, useStats } from "./api"
import { CodeBlock, ConfidenceBar, MicroBadge, PanelHeader, SeverityBadge, StatusBadge, relativeTime } from "./bits"
import type { EscalationDTO } from "./types"

const REASON_LABELS: Record<string, string> = {
  MAX_ATTEMPTS: "3-attempt limit exhausted",
  BUDGET_EXHAUSTED: "Budget exhausted before attempt",
  POLICY_PROTECTED_PATH: "Policy Rule #A12 — protected path",
  CRITICAL_SEVERITY: "Critical — human review mandatory",
  NO_SAFE_TEMPLATE: "No safe deterministic template",
}

export function EscalationQueue() {
  const { data, isLoading } = useEscalations()
  const { data: stats } = useStats()
  const resolve = useResolveEscalation()
  const [expanded, setExpanded] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [toastMsg, setToastMsg] = useState<string | null>(null)

  const open = data?.escalations.filter((e) => e.status === "OPEN") ?? []
  const resolved = data?.escalations.filter((e) => e.status !== "OPEN") ?? []
  const protectedGated = open.filter((e) => e.reason === "POLICY_PROTECTED_PATH").length
  const budgetExhausted = open.filter((e) => e.reason === "BUDGET_EXHAUSTED" || e.reason === "MAX_ATTEMPTS").length
  const p1 = open.some((e) => e.finding?.severity === "CRITICAL")

  const act = async (id: string, action: "APPROVE" | "REJECT") => {
    setBusy(id)
    try {
      await resolve.mutateAsync({ id, action })
      setToastMsg(action === "APPROVE" ? "Escalation approved — fix kept for merge review." : "Escalation rejected and closed.")
      setTimeout(() => setToastMsg(null), 4000)
    } catch (err) {
      // a 409 (already resolved elsewhere), 404 (pruned) or network fault previously
      // surfaced as an unhandled rejection — the button just un-busied silently
      const message = err instanceof Error ? err.message : "action failed"
      setToastMsg(`Could not ${action === "APPROVE" ? "approve" : "reject"} — ${message}. Queue refreshed.`)
      setTimeout(() => setToastMsg(null), 4000)
      void resolve.reset()
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-4">
      {/* workbench header */}
      <Reveal>
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              {p1 && <MicroBadge variant="crit">Incident State: P1 Tier</MicroBadge>}
              <h1 className="text-base font-semibold text-zinc-200">Triage &amp; Escalation Workbench</h1>
              <MicroBadge variant="agent">Human-in-the-Loop Clearance</MicroBadge>
              <MicroBadge variant="neutral">scope: all runs</MicroBadge>
            </div>
            <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-zinc-400">
              Findings automatically held for manual engineer sign-off per PRD security guardrail policy — risk
              acceptance stays a human decision (PRD §6).
            </p>
            {/* metric chips row */}
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <MicroBadge variant="warn">{open.length} escalated for review</MicroBadge>
              <MicroBadge variant="crit">{protectedGated} protected-path gated</MicroBadge>
              <MicroBadge variant="neutral">{budgetExhausted} budget exhausted</MicroBadge>
              <MicroBadge variant="telemetry">
                {stats?.totals.suppressed ?? 0} LLM suppressions
              </MicroBadge>
              <MicroBadge variant="neutral">{stats?.totals.unsuppressed ?? 0} unresolved findings</MicroBadge>
            </div>
          </div>
          <AnimatePresence>
            {toastMsg && (
              <motion.div
                key="queue-toast"
                initial={{ x: 12, opacity: 0 }}
                animate={{ x: 0, opacity: 1 }}
                exit={{ x: 12, opacity: 0 }}
                transition={{ duration: 0.2, ease: EASE_OUT }}
                className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-400"
              >
                <Check className="h-3.5 w-3.5 shrink-0" />
                {toastMsg}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </Reveal>

      {/* KPI tiles */}
      <div className="grid gap-3 sm:grid-cols-3">
        <WorkbenchKpi
          icon={Timer}
          tone="crit"
          label="Escalation SLA"
          value={open.length > 0 ? `${open.length} awaiting` : "clear"}
          sub={data?.oldestOpen ? `oldest open ${relativeTime(data.oldestOpen)}` : "queue balanced"}
        />
        <WorkbenchKpi
          icon={ShieldAlert}
          tone="agent"
          label="Auto-Fix Gated"
          value={`${protectedGated} paths`}
          sub="policy rule #A12 enforcement"
        />
        <WorkbenchKpi
          icon={Wrench}
          tone="pass"
          label="Sandbox-Passed Remediations"
          value={String(stats?.totals.verified ?? 0)}
          sub={`apply · tests · re-scan · policy — ${stats?.totals.attempts ?? 0} attempts, ${stats?.totals.failedAttempts ?? 0} failed`}
        />
      </div>

      {isLoading && (
        <Reveal className="flex items-center justify-center gap-3 rounded-md border border-zinc-800 bg-zinc-900 py-10 text-zinc-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span className="text-sm">Loading adjudication queue…</span>
        </Reveal>
      )}

      {open.length === 0 && resolved.length === 0 && !isLoading && (
        <Reveal className="gh-blankslate flex min-h-[240px] flex-col items-center justify-center gap-3">
          <ShieldCheck className="h-6 w-6 text-zinc-400" />
          <p className="text-sm font-medium text-zinc-500">No open escalations — queue is clear</p>
          <p className="max-w-md text-sm leading-relaxed text-zinc-500">
            Escalations appear here when attempts exhaust, budgets breach, or policy requires human review.
          </p>
        </Reveal>
      )}

      {/* adjudication queue */}
      {(open.length > 0 || resolved.length > 0) && (
        <Reveal delay={0.08} y={8}>
          <div className="gh-box overflow-hidden">
            <PanelHeader
              icon={ShieldAlert}
              title="Escalation queue"
              right={
                <>
                  {open.length > 0 && <PulseDot tone="amber" className="h-1.5 w-1.5" />}
                  <span className="gh-counter">{open.length}</span>
                  <span className="hidden text-xs text-zinc-500 sm:inline">
                    open · {resolved.length} resolved · sort: risk × SLA
                  </span>
                </>
              }
            />
            <div className="divide-y divide-zinc-800">
              {[...open, ...resolved].map((e, i) => (
                <EscalationCard
                  key={e.id}
                  e={e}
                  index={i}
                  expanded={expanded === e.id}
                  onToggle={() => setExpanded(expanded === e.id ? null : e.id)}
                  onAct={act}
                  busy={busy === e.id}
                />
              ))}
            </div>
          </div>
        </Reveal>
      )}
    </div>
  )
}

function WorkbenchKpi({
  icon: Icon,
  tone,
  label,
  value,
  sub,
}: {
  icon: typeof Timer
  tone: "crit" | "agent" | "telemetry" | "pass"
  label: string
  value: string
  sub: string
}) {
  return (
    <Reveal y={8} className="h-full">
      <div className="h-full rounded-md border border-zinc-800 bg-zinc-900 p-4">
        <div className="flex items-center gap-2.5">
          <span
            className={cn(
              "flex h-7 w-7 shrink-0 items-center justify-center rounded-md border",
              tone === "crit"
                ? "border-red-500/40 bg-red-500/10"
                : tone === "agent"
                  ? "border-violet-500/40 bg-violet-500/10"
                  : tone === "telemetry"
                    ? "border-cyan-500/40 bg-cyan-500/10"
                    : "border-emerald-500/40 bg-emerald-500/10",
            )}
          >
            <Icon
              className={cn(
                "h-4 w-4",
                tone === "crit" ? "text-red-400" : tone === "agent" ? "text-violet-400" : tone === "telemetry" ? "text-cyan-400" : "text-emerald-400",
              )}
            />
          </span>
          <span className="min-w-0 text-xs font-medium text-zinc-500">{label}</span>
        </div>
        <div className="mt-2 text-xl font-semibold tabular-nums text-zinc-100">{value}</div>
        <div className="mt-1.5 text-xs text-zinc-500">{sub}</div>
      </div>
    </Reveal>
  )
}

function EscalationCard({
  e,
  index,
  expanded,
  onToggle,
  onAct,
  busy,
}: {
  e: EscalationDTO
  index: number
  expanded: boolean
  onToggle: () => void
  onAct: (id: string, action: "APPROVE" | "REJECT") => void
  busy: boolean
}) {
  const f = e.finding
  const isOpen = e.status === "OPEN"
  const ageHours = (Date.now() - new Date(e.createdAt).getTime()) / 3600000
  // SLA countdown — critical findings carry a same-day (<12h) SLA
  const slaHours = f?.severity === "CRITICAL" ? 12 : 48
  const remaining = Math.max(0, slaHours - ageHours)
  const slaBreached = remaining <= 0

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, delay: index * 0.04, ease: EASE_OUT }}
      className={cn(isOpen ? "" : "opacity-75")}
    >
      {/* queue row — GitHub issue-list style */}
      <div className="flex items-start gap-2 px-4 py-3 transition-colors hover:bg-zinc-900">
        {isOpen ? (
          <CircleDot className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
        ) : e.status === "APPROVED" ? (
          <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
        ) : (
          <CircleX className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
        )}
        <div className="min-w-0 flex-1">
          {/* title row */}
          <div className="flex flex-wrap items-center gap-2">
            {f && <SeverityBadge severity={f.severity} />}
            <button
              type="button"
              onClick={onToggle}
              className="text-left text-sm font-semibold text-zinc-200 transition-colors hover:text-cyan-500"
            >
              {f?.title ?? "finding removed"}
            </button>
          </div>

          {/* labels row */}
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <MicroBadge variant={f?.severity === "CRITICAL" ? "crit" : "warn"}>{REASON_LABELS[e.reason] ?? e.reason}</MicroBadge>
            <StatusBadge status={e.status} />
            <span className="font-mono text-xs text-zinc-500">ESC-{e.id.slice(-4).toUpperCase()}</span>
            {isOpen && (
              <span
                className={cn(
                  "gh-label tabular-nums",
                  slaBreached ? "gh-label-danger" : remaining < 4 ? "gh-label-attention" : "gh-label-neutral",
                )}
              >
                <Clock className="h-3 w-3" />
                {slaBreached ? "SLA breached" : `${Math.floor(remaining)}h ${Math.round((remaining % 1) * 60)}m left`}
              </span>
            )}
          </div>

          {/* meta line */}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500">
            <span>{e.repoName}</span>
            <span aria-hidden>·</span>
            {f && (
              <span className="truncate font-mono">
                {f.filePath}:{f.line}
              </span>
            )}
            <span className="ml-auto">{relativeTime(e.createdAt)}</span>
          </div>

          <p className="mt-2 text-sm leading-relaxed text-zinc-400">{e.note}</p>

          {/* status footer + actions */}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onToggle}
              className="inline-flex items-center gap-1 text-xs font-medium text-zinc-500 transition-colors hover:text-zinc-200"
            >
              <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", expanded && "rotate-180")} />
              {f?.attempts.length ?? 0} attempt{f?.attempts.length === 1 ? "" : "s"} · evidence
            </button>
            {isOpen && (
              <div className="ml-auto flex gap-1.5">
                <button
                  type="button"
                  className="gh-btn gh-btn-primary gh-btn-sm"
                  disabled={busy}
                  onClick={() => onAct(e.id, "APPROVE")}
                >
                  {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                  Approve
                </button>
                <button
                  type="button"
                  className="gh-btn gh-btn-danger gh-btn-sm"
                  disabled={busy}
                  onClick={() => onAct(e.id, "REJECT")}
                >
                  <X className="h-3.5 w-3.5" />
                  Reject
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* expanded evidence */}
      <AnimatePresence initial={false}>
        {expanded && f && (
          <motion.div
            key="evidence"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: EASE_OUT }}
            className="overflow-hidden"
          >
            <div className="space-y-3 border-t border-zinc-800 px-4 pb-4 pt-3 sm:px-6">
              <p className="text-sm leading-relaxed text-zinc-400">{f.description}</p>
              <CodeBlock code={f.evidence} highlightLine={f.line} />
              {f.reasoning && (
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium text-zinc-500">LLM triage reasoning</span>
                    <ConfidenceBar value={f.confidence} />
                  </div>
                  <blockquote className="mt-1.5 border-l-[3px] border-zinc-700 pl-3 text-sm leading-relaxed text-zinc-400">
                    {f.reasoning}
                  </blockquote>
                </div>
              )}
              {f.fixHint && (
                <div className="rounded-md border border-cyan-500/30 bg-cyan-500/5 p-3">
                  <div className="flex items-center gap-1.5">
                    <Wrench className="h-3.5 w-3.5 text-cyan-400" />
                    <span className="text-xs font-medium text-cyan-400">Recommended fix (scanner guidance)</span>
                  </div>
                  <p className="mt-1.5 text-sm leading-relaxed text-zinc-300">{f.fixHint}</p>
                </div>
              )}
              {f.attempts.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-zinc-500">Attempt history (fed-forward failures)</div>
                  {f.attempts.map((a) => (
                    <div
                      key={a.attemptNo}
                      className={cn(
                        "rounded-md border border-zinc-800 bg-zinc-900 p-2.5",
                        a.verified && "border-l-2 border-l-emerald-500/60",
                      )}
                    >
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-medium text-zinc-300">#{a.attemptNo}</span>
                        <span className={cn(a.verified ? "text-emerald-400" : "text-red-400")}>{a.result}</span>
                        <span className="text-zinc-500">{a.strategy}</span>
                      </div>
                      {a.failureContext && <p className="mt-1 text-xs leading-relaxed text-zinc-500">{a.failureContext}</p>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}
