"use client"

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query"
import { AnimatePresence, motion } from "framer-motion"
import {
  Activity,
  AlertTriangle,
  Bell,
  CircleCheck,
  CircleDot,
  CircleX,
  ClipboardList,
  FileText,
  Gauge,
  Play,
  Plus,
  ScanLine,
  Settings,
  ShieldCheck,
  Terminal,
  Workflow,
  X,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { useToast } from "@/hooks/use-toast"
import { useEscalations, useRuns, useRunDetail, useSettings, useStats } from "@/components/aegis/api"
import { useAegisRealtime } from "@/components/aegis/realtime"
import { EASE_OUT, PulseDot } from "@/components/aegis/animated"
import { CommandPalette, type ConsoleView } from "@/components/aegis/command-palette"
import { RunLauncher } from "@/components/aegis/run-launcher"
import { LivePipeline } from "@/components/aegis/live-pipeline"
import { FindingsTable } from "@/components/aegis/findings-table"
import { ReportCenter } from "@/components/aegis/report-center"
import { EscalationQueue } from "@/components/aegis/escalation-queue"
import { Dashboard } from "@/components/aegis/dashboard"
import { ExecutionLogs } from "@/components/aegis/logs-view"
import { SettingsDialog } from "@/components/aegis/settings-dialog"
import { STAGES, formatDuration, relativeTime, stageState } from "@/components/aegis/bits"
import type { RunSummary, SocketEvent } from "@/components/aegis/types"

const VIEW_ORDER: ConsoleView[] = ["dashboard", "console", "findings", "escalations", "reports", "logs"]

const TABS: { view: ConsoleView; label: string; icon: typeof Gauge }[] = [
  { view: "dashboard", label: "overview", icon: Gauge },
  { view: "console", label: "pipeline", icon: Workflow },
  { view: "findings", label: "findings", icon: ClipboardList },
  { view: "escalations", label: "escalations", icon: ShieldCheck },
  { view: "reports", label: "reports", icon: FileText },
  { view: "logs", label: "logs", icon: Terminal },
]

/** shell prompt mirrors the active view as a plausible CLI invocation */
const VIEW_COMMANDS: Record<ConsoleView, string> = {
  dashboard: "aegis status --live",
  console: "aegis run --watch",
  findings: "aegis findings --active",
  escalations: "aegis escalations --open",
  reports: "aegis report --diff",
  logs: "aegis tail -f events.log",
}

/** cold-boot sequence — typed POST lines, shown once per browser session */
const BOOT_LINES: { text: string; tone: "ok" | "warn" | "hi" }[] = [
  { text: "AEGIS SECURE SHELL v1.0.4 — cold boot", tone: "hi" },
  { text: "[ ok ] mounting sandbox filesystem .......... done", tone: "ok" },
  { text: "[ ok ] deterministic drivers ................ gitleaks · bandit · semgrep · pip-audit", tone: "ok" },
  { text: "[ ok ] llm bridge handshake ................. established", tone: "ok" },
  { text: "[ ok ] realtime telemetry link ............... ws://aegis:3003", tone: "ok" },
  { text: "[warn] protected-branch policy ............... enforced — pr-only dispatch", tone: "warn" },
  { text: "", tone: "ok" },
  { text: "access granted. welcome, operator.", tone: "hi" },
]

export default function Page() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { staleTime: 1000, refetchOnWindowFocus: false, retry: 1 } },
      }),
  )
  return (
    <QueryClientProvider client={queryClient}>
      <AegisConsole />
    </QueryClientProvider>
  )
}

const DATA_EVENTS = new Set([
  "SCAN_COMPLETE",
  "TRIAGE_COMPLETE",
  "TRIAGE_SUPPRESSED",
  "SEVERITY_ADJUSTED",
  "SANDBOX_VERIFY",
  "ESCALATION_CREATED",
  "PR_PREPARED",
  "REPORT_READY",
  "RUN_COMPLETED",
  "RUN_FAILED",
  "REPO_RESOLVED",
])

// theme is owned by <html>.class — subscribe to its mutations (lint-clean external store)
function subscribeToTheme(callback: () => void) {
  const observer = new MutationObserver(callback)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
  return () => observer.disconnect()
}

function getThemeSnapshot(): "light" | "dark" {
  return document.documentElement.classList.contains("dark") ? "dark" : "light"
}

function getServerThemeSnapshot(): "light" | "dark" {
  return "light"
}

function AegisConsole() {
  const { toast } = useToast()
  const [activeRunId, setActiveRunId] = useState<string | null>(null)
  const [feed, setFeed] = useState<SocketEvent[]>([])
  const [view, setView] = useState<ConsoleView>("dashboard")
  const [connected, setConnected] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [utcClock, setUtcClock] = useState<string | null>(null)
  const [flashDismissed, setFlashDismissed] = useState(false)
  const theme = useSyncExternalStore(subscribeToTheme, getThemeSnapshot, getServerThemeSnapshot)
  const invalidateRef = useRef(0)
  const qc = useQueryClient()

  const { data: runs } = useRuns()
  const { data: settings } = useSettings()
  const { data: stats } = useStats()
  const { data: escalations } = useEscalations()
  // auto-select the newest run until the operator picks one explicitly
  const currentRunId = activeRunId ?? (runs?.[0]?.id ?? null)
  const { data: detail } = useRunDetail(currentRunId)

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark"
    document.documentElement.classList.toggle("dark", next === "dark")
    try {
      localStorage.setItem("aegis-theme", next)
    } catch {
      /* storage unavailable */
    }
  }

  // UTC clock (client-only to avoid hydration mismatch)
  useEffect(() => {
    const tick = () => setUtcClock(new Date().toISOString().slice(11, 19))
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [])

  const throttledInvalidate = (keys: string[][]) => {
    const now = Date.now()
    if (now - invalidateRef.current < 400) return
    invalidateRef.current = now
    for (const key of keys) void qc.invalidateQueries({ queryKey: key })
  }

  useAegisRealtime(
    {
      onEvent: (event) => {
        if (event.runId !== currentRunId) return
        setFeed((prev) => [...prev, event].slice(-300))
        if (DATA_EVENTS.has(event.type)) {
          throttledInvalidate([["run", currentRunId], ["runs"], ["stats"], ["escalations"]])
        }
        if (event.type === "CRITICAL_ALERT") {
          toast({
            title: "Critical finding",
            description: event.message ?? "Severity escalated to Critical — same-day SLA applies.",
            variant: "destructive",
          })
        }
        if (event.type === "REPORT_READY") {
          toast({ title: "Report ready", description: event.message ?? "Markdown, HTML and PDF export available." })
        }
        if (event.type === "RUN_COMPLETED") {
          void qc.invalidateQueries({ queryKey: ["run", currentRunId] })
          void qc.invalidateQueries({ queryKey: ["runs"] })
          void qc.invalidateQueries({ queryKey: ["stats"] })
        }
      },
      onActivity: (activity) => {
        if (activity.runId !== currentRunId && ["RUN_COMPLETED", "RUN_FAILED"].includes(activity.type)) {
          void qc.invalidateQueries({ queryKey: ["runs"] })
          void qc.invalidateQueries({ queryKey: ["stats"] })
        }
      },
      onConnect: setConnected,
    },
    currentRunId,
  )

  // keyboard shortcuts — / search, ⌘K palette, 1-6 view jumps
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        setPaletteOpen((p) => !p)
        return
      }
      if (e.key === "/") {
        e.preventDefault()
        setPaletteOpen(true)
        return
      }
      if (!e.metaKey && !e.ctrlKey && !e.altKey) {
        const idx = ["1", "2", "3", "4", "5", "6"].indexOf(e.key)
        if (idx >= 0) setView(VIEW_ORDER[idx])
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const engineMode = detail?.run.engineMode ?? null
  const llmLive = engineMode === "GROQ" || engineMode === "ZAI"
  const engineLabel =
    engineMode === "ZAI"
      ? `llm · ${detail?.run.llmModel ?? "glm-4-plus"} (bridge)`
      : engineMode === "GROQ"
        ? `llm · ${settings?.groqModel ?? "groq"}`
        : "heuristic engine"
  const activeStatus = detail?.run.status
  const running = activeStatus && !["COMPLETED", "FAILED"].includes(activeStatus)
  const openEscalations = escalations?.escalations.filter((e) => e.status === "OPEN").length ?? 0
  const activeFindings = detail?.findings.filter((f) => !f.suppressed).length ?? 0
  const repoName = detail?.run.repoName ?? null

  // daemon progress — fraction of completed stages on the execution graph
  const daemonProgress = useMemo(() => {
    if (!activeStatus) return 0
    const stageStates = STAGES.map((_, i) => stageState(activeStatus, i, detail?.run.failedStage ?? null))
    return (stageStates.filter((s) => s === "done").length / STAGES.length) * 100
  }, [activeStatus, detail?.run.failedStage])

  const showFlash = settings != null && !settings.groqApiKeySet && !flashDismissed

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <BootSequence />

      {/* terminal title bar — LEDs, brand, tab strip, session cluster.
          Below xl the tab strip wraps onto its own full-width row, so a scrolled
          tab can never slide under the session cluster buttons (matrix overlap). */}
      <header className="term-titlebar sticky top-0 z-30">
        <div className="mx-auto flex min-h-12 w-full max-w-[1440px] flex-wrap items-center px-2 sm:px-3 xl:flex-nowrap">
          <div className="flex shrink-0 items-center gap-1.5 pr-3" aria-hidden>
            <span className="term-led term-led-red" />
            <span className="term-led term-led-amber" />
            <span className="term-led term-led-green" />
          </div>

          <button
            type="button"
            onClick={() => setView("dashboard")}
            className="tap-44 flex shrink-0 items-center gap-2 pl-0.5 pr-3 text-left"
            aria-label="AEGIS home"
          >
            <ShieldCheck className="h-4 w-4 text-emerald-400 crt-glow" />
            <span className="hidden select-none text-[13px] font-bold tracking-[0.28em] text-emerald-300 crt-glow sm:inline">
              AEGIS
            </span>
            <span className="hidden select-none text-xs text-zinc-600 xl:inline">v1.0</span>
          </button>

          {/* Windows-Terminal-style tab strip — recessed zone right of the chrome */}
          <nav
            aria-label="Console sections"
            className="scroll-fade order-last flex w-full min-w-0 items-stretch gap-px self-stretch overflow-x-auto border-t border-[var(--border)] bg-black/20 pl-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden xl:order-none xl:ml-1 xl:w-auto xl:flex-1 xl:border-l xl:border-t-0"
          >
            {TABS.map((t, i) => {
              const isActive = view === t.view
              const count = t.view === "findings" ? activeFindings : t.view === "escalations" ? openEscalations : 0
              return (
                <button
                  key={t.view}
                  type="button"
                  onClick={() => setView(t.view)}
                  aria-current={isActive ? "page" : undefined}
                  data-active={isActive}
                  className="term-tab"
                >
                  <t.icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="hidden lg:inline">{t.label}</span>
                  <span className="term-tab-num">{i + 1}</span>
                  {count > 0 && <span className="term-tab-count">{count > 99 ? "99+" : count}</span>}
                </button>
              )
            })}
            <button
              type="button"
              className="term-tab-plus"
              onClick={() => setPaletteOpen(true)}
              aria-label="New run — open command palette"
              title="New run (⌘K)"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </nav>

          {/* session cluster — link state, clock, scheme, alerts */}
          <div className="flex shrink-0 items-center gap-1 pl-2 xl:ml-auto">
            <span
              className="hidden items-center gap-1.5 text-xs uppercase tracking-[0.12em] text-[var(--gh-header-muted)] xl:flex"
              title={connected ? "Realtime stream connected" : "Realtime stream reconnecting…"}
            >
              {connected ? <PulseDot className="h-1.5 w-1.5" /> : <span className="h-1.5 w-1.5 bg-amber-400" />}
              {connected ? "link" : "off"}
            </span>
            <span className="hidden px-1 text-xs tabular-nums text-[var(--gh-header-muted)] md:inline" suppressHydrationWarning>
              {utcClock ?? "--:--:--"}
            </span>
            <button
              type="button"
              onClick={toggleTheme}
              className="tap-44 rounded-[1px] p-2 transition-colors hover:bg-[var(--gh-header-hover)]"
              aria-label={theme === "dark" ? "Switch to phosphor scheme" : "Switch to midnight scheme"}
              title={theme === "dark" ? "scheme: midnight → phosphor" : "scheme: phosphor → midnight"}
            >
              <ScanLine className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setView("escalations")}
              className="tap-44 relative rounded-[1px] p-2 transition-colors hover:bg-[var(--gh-header-hover)]"
              aria-label={`Alerts — ${openEscalations} open escalations`}
            >
              <Bell className="h-4 w-4" />
              {openEscalations > 0 && (
                <span className="absolute right-0.5 top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-[1px] bg-amber-400 px-1 text-xs font-bold text-black">
                  {openEscalations > 99 ? "99+" : openEscalations}
                </span>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* prompt line — the shell session for the active view */}
      <div className="mx-auto w-full max-w-[1440px] px-3 pt-4 sm:px-4">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2 text-[13px] sm:text-sm">
          <span className="font-bold text-emerald-400 crt-glow">operator@aegis</span>
          <span className="text-zinc-600">:</span>
          <span className="font-bold text-cyan-400">~/{repoName ?? "no-session"}</span>
          <span className="text-zinc-500">$</span>
          <span className="text-zinc-200">
            {VIEW_COMMANDS[view]}
            <span className="aegis-caret" aria-hidden />
          </span>

          <div className="ml-auto flex shrink-0 flex-wrap items-center gap-2">
            <span
              className="hidden items-center gap-1.5 border border-[var(--border)] px-2 py-1 text-xs uppercase tracking-[0.1em] text-zinc-500 md:inline-flex"
              title={
                engineMode === "ZAI"
                  ? `LLM engine · platform bridge (${detail?.run.llmModel ?? "glm-4-plus"}) — Groq unreachable from this network`
                  : engineMode === "GROQ"
                    ? `LLM engine · ${settings?.groqModel}`
                    : "Deterministic fallback engine"
              }
            >
              <span className={cn("h-1.5 w-1.5", llmLive ? "bg-violet-400" : "bg-zinc-600")} />
              {engineLabel}
            </span>
            <button type="button" className="gh-btn gh-btn-sm" onClick={() => setSettingsOpen(true)} title="Scanner config & policy">
              <Settings className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">config</span>
            </button>
            <button type="button" className="gh-btn gh-btn-primary gh-btn-sm" onClick={() => setPaletteOpen(true)} title="Launch a new run (⌘K)">
              <Play className="h-3.5 w-3.5" />
              new run
            </button>
          </div>
        </div>

        {/* session meta — mode, commit, drivers, counts */}
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs uppercase tracking-[0.08em] text-zinc-500">
          <span>
            mode:<span className="ml-1.5 text-zinc-300">{detail?.run.mode === "AUTO_FIX" ? "auto-fix" : detail?.run.mode ? "report-only" : "—"}</span>
          </span>
          {detail?.run.commitSha && (
            <span>
              commit:<span className="ml-1.5 text-zinc-300">@{detail.run.commitSha.slice(0, 7)}</span>
            </span>
          )}
          <span>
            drivers:<span className="ml-1.5 text-zinc-300">gitleaks · bandit · semgrep · pip-audit</span>
          </span>
          <span className="text-amber-400">{openEscalations} open escalations · all runs</span>
          <span>{activeFindings} active findings · this run</span>
          {detail?.run.wallClockMs != null && <span className="hidden sm:inline">{formatDuration(detail.run.wallClockMs)} wall</span>}
        </div>

        {/* run progress hairline while a run is in flight */}
        {running && (
          <div aria-hidden className="mt-3 h-1 w-full overflow-hidden bg-zinc-900">
            <div
              className="term-progress-fill h-full transition-[width] duration-700 ease-out"
              style={{ width: `${Math.max(4, daemonProgress)}%` }}
            />
          </div>
        )}

        {/* flash line — engine running without a Groq key */}
        <AnimatePresence>
          {showFlash && (
            <motion.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15, ease: EASE_OUT }}
              className="mt-3"
            >
              <div className="gh-flash gh-flash-warn !mb-0" role="alert">
                <AlertTriangle className="h-4 w-4 shrink-0 translate-y-0.5 text-amber-400" />
                <p className="min-w-0 flex-1 text-[13px] leading-relaxed">
                  <span className="font-bold text-amber-400">[warn]</span> no groq api key set — llm triage runs on the built-in
                  platform bridge. add a key in{" "}
                  <button type="button" className="gh-link font-semibold" onClick={() => setSettingsOpen(true)}>
                    config
                  </button>{" "}
                  to route through your groq model.
                </p>
                <button
                  type="button"
                  className="tap-44 shrink-0 rounded-[1px] p-1 text-zinc-500 transition-colors hover:bg-zinc-900 hover:text-zinc-300"
                  aria-label="Dismiss notice"
                  onClick={() => setFlashDismissed(true)}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* main viewport — bottom clearance keeps content clear of the pinned statusbar */}
      <main className="mx-auto w-full max-w-[1440px] flex-1 px-3 pb-16 pt-5 sm:px-4">
        <AnimatePresence mode="wait">
          <motion.div
            key={view}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16, ease: EASE_OUT }}
          >
            {view === "dashboard" && (
              <Dashboard onNavigate={setView} onOpenPalette={() => setPaletteOpen(true)} currentRunId={currentRunId} />
            )}
            {view === "console" && (
              <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
                <div className="space-y-4">
                  <RunLauncher activeRunId={currentRunId} onSelectRun={(id) => setActiveRunId(id)} settings={settings} runs={runs ?? []} />
                  <RecentRuns runs={runs ?? []} activeRunId={currentRunId} onSelectRun={(id) => setActiveRunId(id)} />
                </div>
                <div className="min-w-0">
                  <LivePipeline detail={detail ?? null} socketFeed={feed} />
                </div>
              </div>
            )}
            {view === "findings" && <FindingsTable findings={detail?.findings ?? []} />}
            {view === "escalations" && <EscalationQueue />}
            {view === "reports" && <ReportCenter />}
            {view === "logs" && <ExecutionLogs runs={runs ?? []} activeRunId={currentRunId} onSelectRun={(id) => setActiveRunId(id)} socketFeed={feed} />}
          </motion.div>
        </AnimatePresence>
      </main>

      {/* status bar — tmux-style session line pinned to the viewport bottom */}
      <footer className="term-statusbar sticky bottom-0 z-30 mt-auto pb-[env(safe-area-inset-bottom)] shadow-[0_-6px_24px_rgba(0,0,0,0.45)]">
        <div className="scroll-fade mx-auto flex min-h-8 w-full max-w-[1440px] items-stretch overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:px-2">
          {running ? (
            <span className="term-seg text-amber-400">
              <span className="crt-blink" aria-hidden>
                ▮
              </span>
              {activeStatus?.toLowerCase()}
            </span>
          ) : activeStatus === "COMPLETED" ? (
            <span className="term-seg text-emerald-400">▮ sealed</span>
          ) : activeStatus === "FAILED" ? (
            <span className="term-seg text-red-400">▮ failed</span>
          ) : (
            <span className="term-seg text-zinc-500">▯ standby</span>
          )}
          <button
            type="button"
            className="term-seg term-seg-click hidden sm:inline-flex"
            onClick={() => setView("console")}
            title="Active repository — open pipeline"
          >
            repo {repoName ?? "—"}
          </button>
          <button
            type="button"
            className="term-seg term-seg-click"
            onClick={() => setView("findings")}
            title="Unresolved findings in the active run — open findings queue"
          >
            findings {activeFindings}
          </button>
          <button
            type="button"
            className={cn("term-seg term-seg-click", openEscalations > 0 && "text-amber-400")}
            onClick={() => setView("escalations")}
            title="Open escalations across all runs — open the review queue"
          >
            queue {openEscalations}
          </button>
          <span className="ml-auto shrink-0" aria-hidden />
          <span className="term-seg hidden md:inline-flex" title="Engine serving the active run">
            {engineLabel}
          </span>
          <span className={cn("term-seg", connected ? "text-emerald-400" : "text-amber-400")} title={connected ? "Realtime stream connected" : "Realtime stream is off on a direct :3000 visit — live events flow through the gateway (:81). Data still loads over HTTP."}>
            ws:{connected ? "link" : "off · :81"}
          </span>
          <span className="term-seg tabular-nums" suppressHydrationWarning>
            {utcClock ?? "--:--:--"} utc
          </span>
          <span className="term-seg hidden sm:inline-flex">
            <kbd className="gh-kbd">⌘K</kbd> cmds
          </span>
        </div>
      </footer>

      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        onNavigate={setView}
        onOpenSettings={() => setSettingsOpen(true)}
        onLaunched={(runId) => {
          setActiveRunId(runId)
          setView("console")
        }}
        onSelectRun={(runId) => {
          setActiveRunId(runId)
          setView("console")
        }}
      />
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} hideTrigger />
    </div>
  )
}

/* ---------- boot sequence — typed POST output, one shot per session ---------- */

function BootSequence() {
  const [show, setShow] = useState(true)
  const [count, setCount] = useState(0)
  const doneRef = useRef(false)

  const finish = useCallback(() => {
    if (doneRef.current) return
    doneRef.current = true
    try {
      sessionStorage.setItem("aegis-booted", "1")
    } catch {
      /* storage unavailable */
    }
    setShow(false)
  }, [])

  useEffect(() => {
    let intervalId: number | undefined
    // gate + typing are deferred to a task so the effect body performs no
    // synchronous state updates (React Compiler set-state-in-effect contract)
    const armId = window.setTimeout(() => {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      let booted = false
      try {
        booted = sessionStorage.getItem("aegis-booted") === "1"
      } catch {
        /* storage unavailable */
      }
      if (reduce || booted) {
        doneRef.current = true
        setShow(false)
        return
      }
      let i = 0
      intervalId = window.setInterval(() => {
        i += 1
        setCount(i)
        if (i >= BOOT_LINES.length) {
          window.clearInterval(intervalId)
          window.setTimeout(finish, 750)
        }
      }, 170)
    }, 0)
    window.addEventListener("keydown", finish)
    return () => {
      window.clearTimeout(armId)
      if (intervalId !== undefined) window.clearInterval(intervalId)
      window.removeEventListener("keydown", finish)
    }
  }, [finish])

  const tones: Record<string, string> = {
    ok: "text-emerald-400",
    warn: "text-amber-400",
    hi: "font-bold text-emerald-300 crt-glow",
  }

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          key="boot"
          exit={{ opacity: 0 }}
          transition={{ duration: 0.5, ease: "easeOut" }}
          className="fixed inset-0 z-[9990] flex cursor-pointer items-center justify-center bg-[#020806]"
          onClick={finish}
          role="status"
          aria-label="AEGIS console booting — click or press any key to skip"
        >
          <div className="w-full max-w-2xl px-6 text-[12px] leading-6 sm:text-[13px]">
            {BOOT_LINES.slice(0, count).map((line, i) => (
              <div key={i} className={tones[line.tone] ?? "text-zinc-400"}>
                {line.text || "\u00A0"}
              </div>
            ))}
            <div className="mt-4 text-zinc-300">
              <span className="text-emerald-400">operator@aegis</span>:<span className="text-cyan-400">~</span>$ <span className="aegis-caret" aria-hidden />
            </div>
            <div className="mt-6 text-xs uppercase tracking-[0.2em] text-zinc-600">press any key to skip</div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

function RecentRuns({
  runs,
  activeRunId,
  onSelectRun,
}: {
  runs: RunSummary[]
  activeRunId: string | null
  onSelectRun: (id: string) => void
}) {
  const statusColor = (status: string) => {
    switch (status) {
      case "COMPLETED":
        return "text-emerald-400"
      case "FAILED":
        return "text-red-400"
      default:
        return "text-amber-400"
    }
  }
  const sorted = useMemo(() => [...runs].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 8), [runs])

  return (
    <div className="gh-box">
      <div className="gh-box-header">
        <Activity className="h-3.5 w-3.5 text-zinc-500" />
        <span className="text-xs font-bold">run history</span>
        <span className="ml-auto gh-counter">{runs.length}</span>
      </div>
      <div className="aegis-feed max-h-96 divide-y divide-border overflow-y-auto">
        {sorted.length === 0 && <div className="px-4 py-8 text-center text-sm text-zinc-500">No runs yet.</div>}
        {sorted.map((r) => {
          const isActive = r.id === activeRunId
          const isRunning = !["COMPLETED", "FAILED"].includes(r.status)
          return (
            <button
              key={r.id}
              type="button"
              onClick={() => onSelectRun(r.id)}
              aria-current={isActive ? "true" : undefined}
              className={cn(
                "flex w-full flex-col gap-1 px-4 py-2.5 text-left transition-colors hover:bg-zinc-900",
                isActive && "bg-zinc-900",
              )}
            >
              <div className="flex min-w-0 items-center gap-2">
                {r.status === "COMPLETED" ? (
                  <CircleCheck className="h-4 w-4 shrink-0 text-emerald-400" />
                ) : r.status === "FAILED" ? (
                  <CircleX className="h-4 w-4 shrink-0 text-red-400" />
                ) : (
                  <CircleDot className={cn("h-4 w-4 shrink-0 text-amber-400", isRunning && "animate-pulse")} />
                )}
                <span className="truncate text-sm font-medium text-zinc-200">{r.repoName}</span>
                <span className="ml-auto shrink-0 text-xs tabular-nums text-zinc-500">{relativeTime(r.startedAt)}</span>
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500">
                <span className={statusColor(r.status)}>{r.status.toLowerCase()}</span>
                <span className="tabular-nums">{r.counts.findings} findings</span>
                <span className="tabular-nums">{formatDuration(r.wallClockMs)}</span>
                <span className="gh-label gh-label-neutral ml-auto !px-2 !py-0">{r.mode === "AUTO_FIX" ? "Auto-fix" : "Report"}</span>
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )
}
