"use client"

// Shared presentation bits for the AEGIS console — GitHub (Primer) design
// language: issue-style Labels, tinted Counters, Box headers, code blobs,
// GitHub diff colors, and the 5-stage deterministic execution graph model.
import { useState } from "react"
import { AlertTriangle, Check, ChevronRight, Copy, ShieldAlert, ShieldCheck, Sparkles, X } from "lucide-react"
import { motion } from "framer-motion"
import { cn } from "@/lib/utils"
import { EASE_OUT } from "./animated"
import type { FindingDTO, RunStatus, Severity } from "./types"

/* ---------- micro-badges (GitHub Label pills) ---------- */

export type BadgeVariant = "pass" | "warn" | "crit" | "agent" | "telemetry" | "neutral"

const MICRO_BADGE_STYLES: Record<BadgeVariant, string> = {
  pass: "gh-label gh-label-success",
  warn: "gh-label gh-label-attention",
  crit: "gh-label gh-label-danger",
  agent: "gh-label gh-label-done",
  telemetry: "gh-label gh-label-accent",
  neutral: "gh-label gh-label-neutral",
}

/** GitHub issue-label pill: rounded-full, tinted fill, 12px medium weight. */
export function MicroBadge({
  variant = "neutral",
  className,
  children,
}: {
  variant?: BadgeVariant
  className?: string
  children: React.ReactNode
}) {
  return (
    <span className={cn("inline-flex", MICRO_BADGE_STYLES[variant], className)}>
      {children}
    </span>
  )
}

/* ---------- status dots (Primer emphasis colors) ---------- */

export function StatusDot({ tone = "pass", className, pulse }: { tone?: "pass" | "warn" | "crit" | "agent" | "telemetry" | "idle"; className?: string; pulse?: boolean }) {
  const bg =
    tone === "pass"
      ? "bg-emerald-400"
      : tone === "warn"
        ? "bg-amber-400"
        : tone === "crit"
          ? "bg-red-400"
          : tone === "agent"
            ? "bg-violet-400"
            : tone === "telemetry"
              ? "bg-cyan-400"
              : "bg-zinc-600"
  return (
    <span aria-hidden className={cn("relative inline-block h-2 w-2 shrink-0 rounded-full", bg, className)}>
      {pulse && <span className={cn("absolute inset-0 animate-ping rounded-full opacity-60", bg)} style={{ animationDuration: "1.8s" }} />}
    </span>
  )
}

/* ---------- panel header (tmux pane title strip) ---------- */

export function PanelHeader({
  icon: Icon,
  title,
  right,
  className,
}: {
  icon: React.ComponentType<{ className?: string }>
  title: React.ReactNode
  right?: React.ReactNode
  className?: string
}) {
  return (
    <div className={cn("flex flex-wrap items-center gap-2 border-b border-zinc-800 bg-zinc-900/60 px-3 py-2", className)}>
      {Icon && <Icon className="h-3.5 w-3.5 shrink-0 text-emerald-400" />}
      <span className="text-xs font-bold uppercase tracking-[0.14em] text-zinc-300">{title}</span>
      {right && <span className="ml-auto flex items-center gap-2">{right}</span>}
    </div>
  )
}

/* ---------- severity & status taxonomy (GitHub Label semantics) ---------- */

export const SEVERITY_STYLES: Record<Severity, string> = {
  CRITICAL: "gh-label gh-label-danger",
  HIGH: "gh-label bg-orange-400/10 text-orange-400 border-orange-400/40",
  MEDIUM: "gh-label gh-label-attention",
  LOW: "gh-label gh-label-neutral",
}

export const SEVERITY_DOT: Record<Severity, string> = {
  CRITICAL: "bg-red-500",
  HIGH: "bg-orange-400",
  MEDIUM: "bg-amber-400",
  LOW: "bg-zinc-600",
}

export const STATUS_STYLES: Record<string, string> = {
  DETECTED: "gh-label gh-label-neutral",
  TRIAGED: "gh-label gh-label-neutral",
  REPORTED: "gh-label gh-label-accent",
  SUPPRESSED: "gh-label gh-label-neutral",
  PATCHING: "gh-label gh-label-done",
  VERIFIED: "gh-label gh-label-success",
  ESCALATED: "gh-label gh-label-attention",
  FAILED: "gh-label gh-label-danger",
  HUMAN_APPROVED: "gh-label gh-label-success",
  HUMAN_REJECTED: "gh-label gh-label-neutral",
  OPEN: "gh-label gh-label-attention",
  APPROVED: "gh-label gh-label-success",
  REJECTED: "gh-label gh-label-neutral",
}

export function SeverityBadge({ severity, className }: { severity: Severity; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5", SEVERITY_STYLES[severity], className)}>
      <span className={cn("h-2 w-2 rounded-full", SEVERITY_DOT[severity], severity === "CRITICAL" && "animate-pulse")} />
      {severity.charAt(0) + severity.slice(1).toLowerCase()}
    </span>
  )
}

export function StatusBadge({ status }: { status: string }) {
  return (
    <span className={cn("inline-flex", STATUS_STYLES[status] ?? "gh-label gh-label-neutral")}>
      {status.charAt(0) + status.slice(1).toLowerCase()}
    </span>
  )
}

/* ---------- deterministic execution graph (design: 5-stage pipeline) ---------- */

export interface PipelineStage {
  key: string
  label: string
  short: string
  statuses: RunStatus[]
  icon: typeof ShieldCheck
  hint: string
  /** accent used for the active-stage progress bar */
  accent: "agent" | "telemetry" | "pass"
}

export const STAGES: PipelineStage[] = [
  {
    key: "SCAN",
    label: "Multi-Driver Scan",
    short: "Scan",
    statuses: ["RESOLVING", "CLONING", "SCANNING"],
    icon: ShieldCheck,
    hint: "4 deterministic drivers set ground truth",
    accent: "pass",
  },
  {
    key: "TRIAGE",
    label: "Triage & Dedup",
    short: "Triage",
    statuses: ["TRIAGING"],
    icon: Sparkles,
    hint: "LLM dedup, severity, FP suppression",
    accent: "agent",
  },
  {
    key: "PATCH",
    label: "Autonomous Patch Draft",
    short: "Patch",
    statuses: ["REMEDIATING"],
    icon: ShieldCheck,
    hint: "LLM patch synthesis · 3 attempts · budgets",
    accent: "agent",
  },
  {
    key: "SANDBOX",
    label: "Docker Sandbox Gate",
    short: "Sandbox",
    statuses: [],
    icon: ShieldAlert,
    hint: "Isolation: pytest + re-scan + policy",
    accent: "telemetry",
  },
  {
    key: "DISPATCH",
    label: "PR & Audit Dispatch",
    short: "Dispatch",
    statuses: ["REPORTING"],
    icon: ShieldCheck,
    hint: "Markdown/HTML/PDF + staged PR",
    accent: "pass",
  },
]

const STATUS_ORDER: RunStatus[] = ["RESOLVING", "CLONING", "SCANNING", "TRIAGING", "REMEDIATING", "REPORTING", "COMPLETED", "FAILED"]

/** Map a raw run status onto the 5-stage execution graph. */
export function stageState(
  status: RunStatus,
  stageIdx: number,
  failedStage?: number | null,
): "done" | "active" | "idle" {
  if (status === "COMPLETED") return "done"
  const current = STATUS_ORDER.indexOf(status)
  if (status === "FAILED") {
    // The engine persists the graph stage a run died in (Run.failedStage). Stages
    // before it completed; it and everything after never ran. The previous
    // `Math.floor((current + 1) / 1.4)` formula evaluated every stage as done —
    // a failed run painted the whole graph green and hid where it died.
    const diedAt = failedStage ?? 0
    return stageIdx < diedAt ? "done" : "idle"
  }
  if (STAGES[stageIdx].statuses.includes(status)) return "active"
  if (stageIdx === 3) {
    // sandbox gate: interleaved with patch drafting, so it is live during
    // REMEDIATING and completed once the pipeline moves past it — previously
    // it flipped back to "queued" during REPORTING
    if (status === "REMEDIATING") return "active"
    if (current > STATUS_ORDER.indexOf("REMEDIATING")) return "done"
    return "idle"
  }
  const stageStatuses = STAGES[stageIdx].statuses
  const stageStartOrder = stageStatuses.length ? STATUS_ORDER.indexOf(stageStatuses[0]) : current + 1
  if (current > stageStartOrder) return "done"
  return "idle"
}

/** Progress fraction for a stage card on the execution graph. */
export function stageProgress(status: RunStatus, stageIdx: number, failedStage?: number | null): number {
  const state = stageState(status, stageIdx, failedStage)
  if (state === "done") return 100
  if (state === "active") return 62
  return 0
}

export function CodeBlock({ code, highlightLine, className }: { code: string; highlightLine?: number; className?: string }) {
  const lines = code.split("\n")
  const [copied, setCopied] = useState(false)

  const copy = async () => {
    try {
      await navigator.clipboard?.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {
      /* clipboard unavailable */
    }
  }

  return (
    <div className={cn("group/code relative overflow-x-auto rounded-md border border-zinc-800 bg-zinc-900 font-mono text-xs leading-5", className)}>
      <button
        type="button"
        onClick={copy}
        title="Copy evidence"
        className="absolute right-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-md border border-zinc-800 bg-[var(--canvas)] text-zinc-500 opacity-0 transition-opacity hover:text-[var(--accent-fg)] group-hover/code:opacity-100"
      >
        {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
      </button>
      {lines.map((line, i) => {
        const numbered = /^(\d+)\t/.exec(line)
        const lineNo = numbered ? parseInt(numbered[1], 10) : i + 1
        const content = numbered ? line.slice(numbered[0].length) : line
        const isHit = highlightLine === lineNo
        return (
          <div
            key={i}
            className={cn(
              "flex gap-4 whitespace-pre px-2 transition-colors",
              isHit && "bg-red-500/10",
            )}
          >
            <span className="w-10 shrink-0 select-none text-right text-zinc-600">{numbered ? lineNo : "»"}</span>
            <span className={cn("pr-16", isHit ? "font-semibold text-red-300" : "text-zinc-300")}>{content || " "}</span>
          </div>
        )
      })}
    </div>
  )
}

export function DiffBlock({ oldCode, newCode }: { oldCode: string; newCode: string }) {
  const oldLines = oldCode.split("\n")
  const newLines = newCode.split("\n")
  return (
    <div className="overflow-x-auto rounded-md border border-zinc-800 bg-zinc-900 font-mono text-xs leading-5">
      {oldLines.map((l, i) => (
        <div key={`o${i}`} className="flex gap-2 whitespace-pre bg-red-500/10 px-3 py-px">
          <span className="select-none text-red-400">-</span>
          <span className="text-zinc-300">{l || " "}</span>
        </div>
      ))}
      {newLines.map((l, i) => (
        <div key={`n${i}`} className="flex gap-2 whitespace-pre bg-emerald-500/10 px-3 py-px">
          <span className="select-none text-emerald-400">+</span>
          <span className="text-zinc-300">{l || " "}</span>
        </div>
      ))}
      <div className="border-t border-zinc-800 bg-[var(--canvas-subtle)] px-3 py-1 text-xs text-zinc-500">
        <span className="text-red-400">−{oldLines.length}</span> <span className="text-emerald-400">+{newLines.length}</span> lines
      </div>
    </div>
  )
}

export function GatePill({ passed, name }: { passed: boolean; name: string }) {
  return (
    <motion.span
      initial={{ opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.15, ease: EASE_OUT }}
      className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium", passed ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400" : "border-red-500/40 bg-red-500/10 text-red-400")}
    >
      {passed ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />}
      {name}
    </motion.span>
  )
}

export function ConfidenceBar({ value }: { value: number | null }) {
  if (value == null) return null
  const pct = Math.round(value * 100)
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-16 overflow-hidden rounded-full bg-zinc-800">
        <motion.div
          initial={{ width: 0 }}
          animate={{ width: `${pct}%` }}
          transition={{ duration: 0.6, ease: EASE_OUT }}
          className={cn("h-full rounded-full", value >= 0.8 ? "bg-emerald-500" : value >= 0.6 ? "bg-amber-400" : "bg-orange-400")}
        />
      </div>
      <span className="text-xs tabular-nums text-zinc-500">{pct}%</span>
    </div>
  )
}

export function ToolBadge({ tool }: { tool: string }) {
  const labels: Record<string, string> = {
    gitleaks: "Gitleaks",
    bandit: "Bandit",
    semgrep: "Semgrep",
    "pip-audit": "pip-audit",
    "cf-skill": "CF skill",
  }
  const dots: Record<string, string> = {
    gitleaks: "bg-red-500",
    bandit: "bg-amber-400",
    semgrep: "bg-teal-400",
    "pip-audit": "bg-violet-400",
    "cf-skill": "bg-orange-400",
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-800 bg-[var(--canvas)] px-2.5 py-0.5 text-xs font-medium text-zinc-400">
      <span className={cn("h-2 w-2 rounded-full", dots[tool] ?? "bg-zinc-600")} />
      {labels[tool] ?? tool}
    </span>
  )
}

export function findingKey(f: FindingDTO): string {
  return `${f.filePath}:${f.line}`
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms == null) return "—"
  if (ms < 1000) return `${ms}ms`
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`
  return `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`
}

export function formatCost(usd: number | null | undefined): string {
  if (usd == null) return "—"
  if (usd === 0) return "$0"
  if (usd < 0.01) return `$${usd.toFixed(5)}`
  return `$${usd.toFixed(3)}`
}

export function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime()
  if (diff < 5000) return "now"
  if (diff < 60000) return `${Math.round(diff / 1000)}s ago`
  if (diff < 3600000) return `${Math.round(diff / 60000)}m ago`
  return `${Math.round(diff / 3600000)}h ago`
}

export { AlertTriangle, ChevronRight, ShieldAlert }
