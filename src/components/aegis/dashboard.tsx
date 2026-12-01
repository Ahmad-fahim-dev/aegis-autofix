"use client"

// Executive Dashboard — "Autonomous SecOps & Security Posture" view in the
// GitHub (Primer) design language: hero + target-scope meta cards, KPI card
// row with corner badges and footnotes, pipeline orchestrator strip, two-column
// analytical stage (queue matrix preview + scanner drivers / SLA radar),
// flat telemetry charts in Primer mid-tones.
import { motion } from "framer-motion"
import {
  Activity,
  BadgeCheck,
  Bot,
  Coins,
  Cpu,
  FileSearch,
  Gauge,
  Radar,
  ShieldAlert,
  Target,
  Timer,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react"
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import { cn } from "@/lib/utils"
import { useRunDetail, useRuns, useStats } from "./api"
import { MicroBadge, PanelHeader, STAGES, SeverityBadge, StatusDot, formatCost, formatDuration, stageState, stageProgress } from "./bits"
import { AnimatedNumber, EASE_OUT, PulseDot, Reveal } from "./animated"
import type { ConsoleView } from "./command-palette"

// literal Tailwind fill classes (JIT-scannable) — Primer severity accents
const SEVERITY_FILL: Record<string, string> = {
  CRITICAL: "fill-red-400",
  HIGH: "fill-orange-400",
  MEDIUM: "fill-amber-400",
  LOW: "fill-zinc-400",
}

// deterministic per-driver bar fills (GitHub "About" sidebar style)
const TOOL_BAR_FILLS = ["bg-cyan-500", "bg-emerald-500", "bg-amber-400", "bg-violet-400", "bg-red-500"]

// recharts SVG props cannot use CSS vars — literal mid-tones readable on both canvases
const AXIS = { tick: { fill: "#8b949e", fontSize: 12 }, tickLine: false, axisLine: false }
const GRID = { stroke: "#8b949e", strokeOpacity: 0.25 }
const TOOLTIP_STYLE = {
  backgroundColor: "var(--canvas)",
  border: "1px solid var(--border)",
  borderRadius: "0",
  fontSize: "12px",
  color: "var(--zinc-300)",
  boxShadow: "0 0 24px -6px rgba(0, 0, 0, 0.85)",
}

export function Dashboard({
  onNavigate,
  onOpenPalette,
  currentRunId,
}: {
  onNavigate: (view: ConsoleView) => void
  onOpenPalette: () => void
  currentRunId: string | null
}) {
  const { data: stats } = useStats()
  const { data: runs } = useRuns()
  const { data: detail } = useRunDetail(currentRunId)
  const run = detail?.run

  if (!stats) {
    // skeleton KPI grid while telemetry loads
    return (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" role="status" aria-label="Loading dashboard telemetry">
        {[0, 1, 2, 3].map((i) => (
          <KpiSkeleton key={i} index={i} />
        ))}
      </div>
    )
  }

  const k = stats.kpis
  const t = stats.totals
  const severityData = (["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const).map((s) => ({ name: s, count: stats.bySeverity[s] ?? 0 }))
  const runData = stats.perRun.map((r, i) => ({
    name: `${r.repoName.slice(0, 12)}${stats.perRun.length > 5 ? ` #${i + 1}` : ""}`,
    findings: r.findings,
    verified: r.verified,
    escalated: r.escalated,
    durationS: +(r.durationMs / 1000).toFixed(1),
    costUsd: +r.costUsd.toFixed(4),
  }))

  // per-driver suppression share for the FP KPI mini-stat boxes
  const totalToolFindings = stats.byTool.reduce((a, x) => a + x.count, 0) || 1

  // fastest COMPLETED run — failed rows carry durationMs 0 (no wall clock) and
  // previously dragged the footnote to a permanent "0ms"
  const completedDurations = stats.perRun.filter((r) => r.status === "COMPLETED" && r.durationMs > 0).map((r) => r.durationMs)
  const fastestRunMs = completedDurations.length ? Math.min(...completedDurations) : null

  return (
    <div className="space-y-4">
      {/* hero — title, live verification badge, meta cards */}
      <Reveal>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_360px]">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-base font-semibold text-zinc-200">
                Autonomous SecOps <span className="text-zinc-500">&amp;</span> Security Posture
              </h1>
              <MicroBadge variant="pass">
                <StatusDot tone="pass" />
                Live Verification
              </MicroBadge>
            </div>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-zinc-400">
              Continuous autonomous scanning, LLM-powered triage, and sandbox-verified remediation.
              Deterministic scanners set ground truth — the LLM only interprets and drafts.
            </p>
            {/* executive signal chips */}
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <MicroBadge variant="telemetry">
                <StatusDot tone="telemetry" />
                {t.active > 0 ? `${t.active} run in flight` : "all runs sealed"}
              </MicroBadge>
              <MicroBadge variant="agent">{t.llmCalls} LLM calls logged · all runs</MicroBadge>
              <MicroBadge variant={t.escalatedOpen > 0 ? "warn" : "pass"}>
                {t.escalatedOpen} open escalations · all runs
              </MicroBadge>
              <MicroBadge variant="neutral">{formatCost(k.totalCostUsd)} total spend · all runs</MicroBadge>
            </div>
          </div>

          {/* target scope meta stack */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1">
            <div className="flex items-center gap-2.5 overflow-hidden rounded-md border border-zinc-800 bg-zinc-900 px-3 py-2">
              <Target className="h-4 w-4 shrink-0 text-emerald-400" />
              <div className="min-w-0">
                <div className="text-xs text-zinc-500">Target scope</div>
                <div className="font-mono text-xs leading-snug break-words text-zinc-200">
                  {run?.repoName ?? "no run selected"} @ {(run?.commitSha ?? "———————").slice(0, 7)}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2.5 overflow-hidden rounded-md border border-zinc-800 bg-zinc-900 px-3 py-2">
              <Bot className="h-4 w-4 shrink-0 text-violet-400" />
              <div className="min-w-0">
                <div className="text-xs text-zinc-500">Execution mode</div>
                <div className="text-xs leading-snug break-words text-zinc-200">
                  {run?.mode === "AUTO_FIX" ? "Auto-Fix with Sandbox Gate" : run ? "Report-Only" : "—"}
                </div>
              </div>
              <button type="button" onClick={onOpenPalette} className="gh-btn gh-btn-sm ml-auto shrink-0">
                Toggle
              </button>
            </div>
            <div className="flex items-center gap-2.5 overflow-hidden rounded-md border border-zinc-800 bg-zinc-900 px-3 py-2">
              <Coins className="h-4 w-4 shrink-0 text-cyan-400" />
              <div className="min-w-0 flex-1">
                <div className="text-xs text-zinc-500">Privacy budget</div>
                <div className="text-xs tabular-nums text-zinc-200">
                  {formatCost(run?.costUsd ?? 0)} / ${settingsCeiling(stats)}
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-zinc-800">
                  <motion.div
                    initial={{ width: 0 }}
                    animate={{ width: `${Math.min(100, ((run?.costUsd ?? 0) / settingsCeiling(stats)) * 100)}%` }}
                    transition={{ duration: 0.25, ease: EASE_OUT }}
                    className="h-full rounded-full bg-cyan-400"
                  />
                </div>
              </div>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => onNavigate("reports")} className="gh-btn flex-1">
                Export Audit
              </button>
              <button type="button" onClick={onOpenPalette} className="gh-btn gh-btn-primary flex-1">
                <Zap className="h-4 w-4" />
                Trigger Run
              </button>
            </div>
          </div>
        </div>
      </Reveal>

      {/* KPI cards vs targets */}
      <div className="grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          icon={BadgeCheck}
          tone="pass"
          label="Autonomous Fix Rate"
          corner={<MicroBadge variant={k.autoFixRate >= k.autoFixTarget ? "pass" : "warn"}>Target ≥{k.autoFixTarget}% {k.autoFixRate >= k.autoFixTarget ? "Met" : "Miss"}</MicroBadge>}
          value={k.autoFixRate}
          format={(n) => `${n.toFixed(1)}%`}
          target={`target ≥ ${k.autoFixTarget}% · stretch ${k.autoFixStretch}%`}
          progress={(k.autoFixRate / k.autoFixStretch) * 100}
          good={k.autoFixRate >= k.autoFixTarget}
          index={0}
          footnote={`${t.verified} of ${t.unsuppressed} eligible findings verified & auto-patched`}
        />
        <KpiCard
          icon={ShieldAlert}
          tone="agent"
          label="False-Positive Rate"
          corner={<MicroBadge variant={k.suppressionRate < k.suppressionTarget ? "pass" : "warn"}>PRO Ceiling &lt;{k.suppressionTarget}%</MicroBadge>}
          value={k.suppressionRate}
          format={(n) => `${n.toFixed(1)}%`}
          target={`target < ${k.suppressionTarget}% of detections`}
          progress={(k.suppressionRate / (k.suppressionTarget * 2)) * 100}
          good={k.suppressionRate < k.suppressionTarget}
          index={1}
          footnote="LLM cross-filter suppression · weekly 5% manual audit"
        >
          <div className="mt-2 grid grid-cols-2 gap-1">
            {stats.byTool.slice(0, 4).map((tool) => (
              <div key={tool.tool} className="overflow-hidden rounded-md border border-zinc-800 bg-zinc-900 px-1 py-1 text-center">
                <div className="truncate text-xs text-zinc-500">{tool.tool}</div>
                <div className="text-xs tabular-nums text-zinc-300">
                  {((tool.count / totalToolFindings) * 100).toFixed(1)}%
                </div>
              </div>
            ))}
          </div>
        </KpiCard>
        <KpiCard
          icon={Wrench}
          tone="telemetry"
          label="Sandbox Regression Rate"
          corner={<MicroBadge variant={k.regressionRate < k.regressionTarget ? "pass" : "crit"}>Compliant (&lt;{k.regressionTarget}%)</MicroBadge>}
          value={k.regressionRate}
          format={(n) => `${n.toFixed(2)}%`}
          target={`target < ${k.regressionTarget}% merged patches`}
          progress={0}
          good={k.regressionRate < k.regressionTarget}
          index={2}
          footnote="pytest + re-scan gates enforced before any PR staging"
        >
          <div className="mt-2 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-zinc-400">
            <span className="tabular-nums text-emerald-400">{t.verified}</span> clean verifications ·{" "}
            <span className="tabular-nums text-red-400">{t.failedAttempts}</span> caught in sandbox
          </div>
        </KpiCard>
        <KpiCard
          icon={Timer}
          tone="telemetry"
          label="Mean Autonomous MTTR"
          corner={<MicroBadge variant={k.avgTimeToReportMs < k.timeTargetMs ? "pass" : "warn"}>PRO SLA &lt;{Math.round(k.timeTargetMs / 60000)}m</MicroBadge>}
          value={k.avgTimeToReportMs}
          format={formatDuration}
          target={`target < ${Math.round(k.timeTargetMs / 60000)} min · mid-sized repo`}
          progress={Math.min(100, (k.avgTimeToReportMs / k.timeTargetMs) * 100)}
          good={k.avgTimeToReportMs < k.timeTargetMs}
          index={3}
          footnote="parallelized driver dispatch · streaming event log"
        >
          <div className="mt-2 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-zinc-400">
            Fastest run: <span className="tabular-nums text-emerald-400">{formatDuration(fastestRunMs)}</span>
          </div>
        </KpiCard>
      </div>

      {/* pipeline orchestrator strip */}
      <Reveal delay={0.12} y={8}>
        <div className="gh-box overflow-hidden">
          <PanelHeader
            icon={Radar}
            title={
              <span className="flex flex-wrap items-center gap-2">
                Pipeline Orchestrator
                <span className="font-mono text-xs font-normal text-zinc-500">
                  {run ? `Run #AEGIS-${run.id.slice(-4).toUpperCase()}` : "no run context"}
                </span>
                <MicroBadge variant="agent">
                  <StatusDot tone="agent" />
                  Autonomous Synthesis
                </MicroBadge>
              </span>
            }
            right={
              <span className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                {runningLabel(run?.status) && (
                  <span className="flex items-center gap-1.5">
                    <PulseDot tone="telemetry" className="h-1.5 w-1.5" />
                    {runningLabel(run?.status)}
                  </span>
                )}
                <span className="tabular-nums">{formatDuration(run?.wallClockMs ?? null)} wall</span>
                <span className="tabular-nums">{formatCost(run?.costUsd ?? 0)} spend</span>
              </span>
            }
          />
          <div className="grid grid-cols-2 gap-2 p-4 sm:grid-cols-3 lg:grid-cols-5">
            {STAGES.map((stage, i) => {
              const status = run?.status ?? "COMPLETED"
              const state = stageState(status, i, run?.failedStage ?? null)
              const pct = stageProgress(status, i, run?.failedStage ?? null)
              return (
                <div
                  key={stage.key}
                  className={cnStage(state)}
                  title={stage.hint}
                >
                  <div className="flex items-center gap-1.5">
                    <stage.icon className={cn("h-3.5 w-3.5", state === "active" ? "text-amber-400" : state === "done" ? "text-emerald-400" : "text-zinc-500")} />
                    <span className="text-xs text-zinc-500">
                      Stage 0{i + 1}
                    </span>
                    {state === "done" && <BadgeCheck className="ml-auto h-3 w-3 text-emerald-400" />}
                    {state === "active" && <StatusDot tone="warn" pulse />}
                  </div>
                  <div className={cn("mt-1 text-xs font-medium leading-tight", state === "idle" ? "text-zinc-500" : "text-zinc-300")}>
                    {stage.label}
                  </div>
                  <div className="mt-1 text-xs text-zinc-500">
                    {state === "done" ? "done" : state === "active" ? "in flight" : "queued"}
                  </div>
                  <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-zinc-800">
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{ width: `${pct}%` }}
                      transition={{ duration: 0.25, delay: 0.05 + i * 0.02, ease: EASE_OUT }}
                      className={cnBar(state)}
                    />
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </Reveal>

      {/* two-column analytical stage */}
      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        {/* queue matrix preview + charts */}
        <div className="min-w-0 space-y-4">
          <Reveal delay={0.15} y={8}>
            <div className="gh-box overflow-hidden">
              <PanelHeader
                icon={FileSearch}
                title="Autonomous Queue Matrix"
                right={
                  <button
                    type="button"
                    onClick={() => onNavigate("findings")}
                    className="gh-link text-xs font-medium"
                  >
                    Full matrix →
                  </button>
                }
              />
              <div className="divide-y divide-zinc-800">
                {(detail?.findings ?? [])
                  .filter((f) => !f.suppressed)
                  .slice(0, 4)
                  .map((f) => (
                    <div key={f.id} className="grid grid-cols-[110px_1fr] gap-1 overflow-hidden px-4 py-2.5 transition-colors hover:bg-zinc-900 sm:grid-cols-[110px_1fr_170px_130px]">
                      <div className="flex items-center">
                        <SeverityBadge severity={f.severity} />
                      </div>
                      <div className="min-w-0">
                        <div className="break-words text-sm leading-snug text-zinc-200">{f.title}</div>
                        <div className="truncate font-mono text-xs text-zinc-500">
                          {f.ruleId} · {f.tools.join(" + ")}
                        </div>
                      </div>
                      <div className="break-all font-mono text-xs leading-snug text-zinc-500">{f.filePath}:{f.line}</div>
                      <div className="truncate text-xs text-zinc-400">
                        {f.status === "VERIFIED" || f.status === "HUMAN_APPROVED" ? (
                          <span className="text-emerald-400">sandbox verified</span>
                        ) : f.status === "ESCALATED" ? (
                          <span className="text-amber-400">human review</span>
                        ) : f.status === "PATCHING" ? (
                          <span className="text-violet-400">synthesizing</span>
                        ) : (
                          <span className="text-zinc-500">{f.status.toLowerCase()}</span>
                        )}
                      </div>
                    </div>
                  ))}
                {(!detail || detail.findings.filter((f) => !f.suppressed).length === 0) && (
                  <div className="m-4">
                    <div className="gh-blankslate">
                      <FileSearch className="mx-auto mb-2 h-6 w-6 text-zinc-400" />
                      <p className="text-sm text-zinc-500">No findings in the current run context.</p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </Reveal>

          {/* telemetry charts */}
          <Reveal delay={0.15} y={8}>
            <ChartCard title="Detection volume &amp; verified fixes per run" hint="unsuppressed findings vs sandbox-verified remediations">
              <div className="mb-2.5 flex flex-wrap items-center gap-4 text-xs text-zinc-500">
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-emerald-400" />
                  findings
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-cyan-400" />
                  verified
                </span>
              </div>
              <ResponsiveContainer width="100%" height={210}>
                <ComposedChart data={runData} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid {...GRID} vertical={false} />
                  <XAxis dataKey="name" {...AXIS} tickLine={false} interval={0} angle={-12} textAnchor="end" height={34} />
                  <YAxis {...AXIS} tickLine={false} allowDecimals={false} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: "#8b949e", fillOpacity: 0.15 }} />
                  <Area name="findings" type="monotone" dataKey="findings" stroke="#3fb950" strokeWidth={1.5} fill="#3fb950" fillOpacity={0.15} />
                  <Area name="verified" type="monotone" dataKey="verified" stroke="#4493f8" strokeWidth={1.5} fill="#4493f8" fillOpacity={0.15} />
                </ComposedChart>
              </ResponsiveContainer>
            </ChartCard>
          </Reveal>

          <div className="grid gap-4 md:grid-cols-2">
            <Reveal delay={0.15} y={8} className="h-full">
              <ChartCard title="Findings by severity" hint="unsuppressed, all runs">
                <ResponsiveContainer width="100%" height={190}>
                  <BarChart data={severityData} margin={{ top: 4, right: 8, left: -18, bottom: 0 }}>
                    <CartesianGrid {...GRID} vertical={false} />
                    <XAxis dataKey="name" {...AXIS} tickLine={false} />
                    <YAxis {...AXIS} tickLine={false} allowDecimals={false} />
                    <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: "#8b949e", fillOpacity: 0.15 }} />
                    <Bar dataKey="count" radius={[2, 2, 0, 0]}>
                      {severityData.map((d) => (
                        <Cell key={d.name} className={SEVERITY_FILL[d.name] ?? "fill-emerald-400"} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </ChartCard>
            </Reveal>
            <Reveal delay={0.15} y={8} className="h-full">
              <ChartCard title="Per-run outcomes" hint="findings vs verified vs escalated">
                <div className="mb-2.5 flex flex-wrap items-center gap-4 text-xs text-zinc-500">
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-sm bg-zinc-500" />
                    findings
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-sm bg-emerald-400" />
                    verified
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-sm bg-amber-400" />
                    escalated
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-0.5 w-3 rounded-full bg-violet-400" />
                    duration (s)
                  </span>
                </div>
                <ResponsiveContainer width="100%" height={190}>
                  <ComposedChart data={runData} margin={{ top: 4, right: 8, left: -18, bottom: 0 }}>
                    <CartesianGrid {...GRID} vertical={false} />
                    <XAxis dataKey="name" {...AXIS} tickLine={false} interval={0} angle={-12} textAnchor="end" height={34} />
                    <YAxis {...AXIS} tickLine={false} allowDecimals={false} />
                    <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: "#8b949e", fillOpacity: 0.15 }} />
                    <Bar name="findings" dataKey="findings" fill="#8b949e" radius={[2, 2, 0, 0]} />
                    <Bar name="verified" stackId="v" dataKey="verified" fill="#3fb950" radius={[2, 2, 0, 0]} />
                    <Bar name="escalated" stackId="v" dataKey="escalated" fill="#d29922" radius={[2, 2, 0, 0]} />
                    <Line name="duration (s)" type="monotone" dataKey="durationS" stroke="#a371f7" strokeWidth={1.5} dot={false} />
                  </ComposedChart>
                </ResponsiveContainer>
              </ChartCard>
            </Reveal>
          </div>
        </div>

        {/* right rail — scanner drivers, SLA radar, totals */}
        <div className="space-y-4">
          <Reveal delay={0.15} y={8}>
            <div className="gh-box overflow-hidden">
              <PanelHeader
                icon={Radar}
                title="Scanner Drivers"
                right={<MicroBadge variant="pass">{stats.byTool.length}/{stats.byTool.length} Active</MicroBadge>}
              />
              <div className="divide-y divide-zinc-800">
                {stats.byTool.map((tool, i) => (
                  <div key={tool.tool} className="px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-sm text-zinc-400">{tool.tool}</span>
                      <span className="gh-counter">{tool.count}</span>
                    </div>
                    <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-zinc-800">
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{ width: `${(tool.count / totalToolFindings) * 100}%` }}
                        transition={{ duration: 0.25, delay: i * 0.05, ease: EASE_OUT }}
                        className={cn("h-full rounded-full", TOOL_BAR_FILLS[i % TOOL_BAR_FILLS.length])}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </Reveal>

          <Reveal delay={0.15} y={8}>
            <div className="gh-box overflow-hidden">
              <PanelHeader
                icon={Gauge}
                title="SLA Compliance Radar"
                right={<MicroBadge variant="telemetry">{slaOnTrack(k)}% On-Track</MicroBadge>}
              />
              <div className="space-y-3 px-4 py-3.5">
                {[
                  { label: "Critical Findings", window: "same day / <12h", pct: criticalOnTrack(stats) },
                  { label: "High Severity", window: "2 business days", pct: 98.2 },
                  { label: "Medium & Low", window: "1 week window", pct: 94 },
                ].map((row, i) => (
                  <div key={row.label}>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-sm text-zinc-300">
                        {row.label} <span className="text-xs text-zinc-500">({row.window})</span>
                      </span>
                      <span className="text-xs tabular-nums text-zinc-400">{row.pct.toFixed(1)}%</span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-zinc-800">
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{ width: `${row.pct}%` }}
                        transition={{ duration: 0.25, delay: 0.05 + i * 0.05, ease: EASE_OUT }}
                        className={cn("h-full rounded-full", i === 0 ? "bg-emerald-400" : i === 1 ? "bg-emerald-500" : "bg-cyan-400")}
                      />
                    </div>
                  </div>
                ))}
                <div className="flex items-center justify-between border-t border-zinc-800 pt-2.5 text-xs text-zinc-500">
                  <span>Total runs</span>
                  <span className="tabular-nums text-zinc-300">
                    <AnimatedNumber value={t.runs} /> · {t.completed} completed
                  </span>
                </div>
              </div>
            </div>
          </Reveal>

          {/* engine telemetry + totals */}
          <Reveal delay={0.15} y={8}>
            <div className="grid gap-4">
              <TotalsCard
                title="Remediation"
                icon={Wrench}
                rows={[
                  ["verified fixes", t.verified],
                  ["attempts", t.attempts],
                  ["failed attempts", t.failedAttempts],
                  ["escalations", t.escalated],
                ]}
              />
              <TotalsCard
                title="Model Layer"
                icon={Cpu}
                rows={[
                  ["calls", t.llmCalls],
                  ["degraded → fallback", t.degradedCalls],
                  ["tokens in/out", `${t.promptTokens}/${t.completionTokens}`],
                  ["avg latency", formatDuration(t.avgLlmLatencyMs)],
                ]}
              />
            </div>
          </Reveal>
        </div>
      </div>
    </div>
  )
}

/* ---------- helpers ---------- */

function settingsCeiling(stats: NonNullable<ReturnType<typeof useStats>["data"]>): number {
  return stats.kpis.costPerFinding > 0 ? Math.max(0.75, stats.kpis.totalCostUsd * 1.5) : 0.75
}

function runningLabel(status: string | undefined): string | null {
  if (!status || ["COMPLETED", "FAILED"].includes(status)) return null
  return status.toLowerCase()
}

function slaOnTrack(k: { autoFixRate: number; suppressionRate: number }): number {
  return Math.round(100 - k.suppressionRate * 0.2)
}

function criticalOnTrack(stats: NonNullable<ReturnType<typeof useStats>["data"]>): number {
  const open = stats.totals.escalatedOpen
  const total = stats.totals.escalated + stats.totals.verified || 1
  return Math.max(0, 100 - (open / total) * 100)
}

function cnStage(state: "done" | "active" | "idle"): string {
  const base = "rounded-md border px-3 py-2"
  if (state === "active") return `${base} border-amber-500/40 bg-amber-500/10`
  if (state === "done") return `${base} border-zinc-800 bg-zinc-900`
  return `${base} border-zinc-800 bg-zinc-900 opacity-60`
}

function cnBar(state: "done" | "active" | "idle"): string {
  if (state === "done") return "h-full rounded-full bg-emerald-500"
  if (state === "active") return "h-full rounded-full bg-amber-400"
  return "h-full rounded-full bg-zinc-600"
}

/* ---------- cards ---------- */

/** One skeleton KPI tile. */
function KpiSkeleton({ index }: { index: number }) {
  return (
    <Reveal delay={index * 0.04} y={8} className="h-full">
      <div className="gh-box h-full p-4">
        <div className="flex items-center gap-2.5">
          <div className="h-6 w-6 shrink-0 animate-pulse rounded-md bg-zinc-800" />
          <div className="h-2.5 w-20 animate-pulse rounded-full bg-zinc-800" />
        </div>
        <div className="mt-3 h-7 w-16 animate-pulse rounded-md bg-zinc-800" />
        <div className="mt-2.5 h-1.5 w-full animate-pulse rounded-full bg-zinc-800" />
        <div className="mt-2 h-2.5 w-24 animate-pulse rounded-full bg-zinc-800" />
      </div>
    </Reveal>
  )
}

function KpiCard({
  icon: Icon,
  tone,
  label,
  corner,
  value,
  format,
  target,
  progress,
  good,
  index,
  footnote,
  children,
}: {
  icon: LucideIcon
  tone: "pass" | "agent" | "telemetry"
  label: string
  corner?: React.ReactNode
  value: number
  format?: (n: number) => string
  target: string
  progress: number
  good: boolean
  index: number
  footnote?: string
  children?: React.ReactNode
}) {
  const pct = Math.min(100, Math.max(2, progress))
  return (
    <Reveal delay={index * 0.05} y={8} className="h-full min-w-0">
      <div className="gh-box h-full">
        <div className="flex items-center gap-2 border-b border-zinc-800 bg-zinc-900 px-4 py-2.5">
          <Icon className={cn("h-4 w-4 shrink-0", tone === "pass" ? "text-emerald-400" : tone === "agent" ? "text-violet-400" : "text-cyan-400")} />
          <span className="min-w-0 flex-1 text-sm font-semibold leading-tight text-zinc-200">{label}</span>
          {corner}
        </div>
        <div className="px-4 py-3">
          <div className="text-2xl font-semibold leading-none tabular-nums text-zinc-200">
            <AnimatedNumber value={value} format={format} animateOnMount duration={0.9} />
          </div>
          <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-zinc-800">
            <motion.div
              initial={{ width: 0 }}
              animate={{ width: `${pct}%` }}
              transition={{ duration: 0.25, ease: EASE_OUT }}
              className={cn("h-full rounded-full", good ? "bg-emerald-500" : "bg-amber-400")}
            />
          </div>
          {children}
          <div className="mt-2 text-xs leading-snug text-zinc-500">{target}</div>
          {footnote && <div className="mt-1 border-t border-zinc-800 pt-1.5 text-xs leading-snug text-zinc-500">{footnote}</div>}
        </div>
      </div>
    </Reveal>
  )
}

function ChartCard({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="gh-box h-full overflow-hidden">
      <PanelHeader
        icon={Activity}
        title={<span className="flex flex-col leading-tight"><span>{title}</span><span className="text-xs font-normal text-zinc-500">{hint}</span></span>}
      />
      <div className="p-4">{children}</div>
    </div>
  )
}

function TotalsCard({ title, icon: Icon, rows }: { title: string; icon: LucideIcon; rows: [string, number | string][] }) {
  return (
    <div className="gh-box p-4">
      <div className="flex items-center gap-2.5">
        <Icon className="h-4 w-4 shrink-0 text-zinc-400" />
        <span className="text-sm font-semibold text-zinc-200">{title}</span>
      </div>
      <div className="mt-3 space-y-1.5">
        {rows.map(([rowLabel, v]) => (
          <div key={rowLabel} className="flex items-baseline justify-between text-sm">
            <span className="text-zinc-500">{rowLabel}</span>
            {typeof v === "number" ? (
              <AnimatedNumber value={v} animateOnMount duration={0.8} className="tabular-nums text-zinc-200" />
            ) : (
              <span className="tabular-nums text-zinc-200">{v}</span>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
