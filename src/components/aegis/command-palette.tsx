"use client"

// Command palette (⌘K / Ctrl+K) — navigate views, switch runs, launch sample runs, open settings.
import { History, Loader2, Play, Search, Settings2, Terminal } from "lucide-react"
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command"
import { useToast } from "@/hooks/use-toast"
import { useRuns, useStartRun } from "./api"
import { relativeTime } from "./bits"

export type ConsoleView = "dashboard" | "console" | "findings" | "escalations" | "reports" | "logs"

const TAB_ITEMS: { value: ConsoleView; label: string; icon: typeof Terminal; hint: string }[] = [
  { value: "dashboard", label: "Executive Dashboard", icon: Search, hint: "KPIs · orchestrator · posture" },
  { value: "console", label: "Remediation Pipeline", icon: Terminal, hint: "live execution graph & run log" },
  { value: "findings", label: "Queue Matrix", icon: Search, hint: "triaged findings, batched by state" },
  { value: "escalations", label: "Triage & Escalation", icon: Search, hint: "human-in-the-loop clearance" },
  { value: "reports", label: "Patch Diff & PRs", icon: Search, hint: "staged diffs · PR payload · audit" },
  { value: "logs", label: "Execution Logs", icon: Terminal, hint: "event-sourced terminal feed" },
]

const LAUNCH_ITEMS: { repoUrl: string; mode: "REPORT_ONLY" | "AUTO_FIX"; label: string; desc: string }[] = [
  {
    repoUrl: "sample://vuln-blog",
    mode: "AUTO_FIX",
    label: "Run vuln-blog · auto-fix",
    desc: "Flask fixture — ~30 planted issues, sandbox-verified fixes",
  },
  {
    repoUrl: "sample://clean-service",
    mode: "REPORT_ONLY",
    label: "Run clean-service · report-only",
    desc: "Payments fixture — 3 residual findings, 1 documented FP",
  },
]

export function CommandPalette({
  open,
  onOpenChange,
  onNavigate,
  onOpenSettings,
  onLaunched,
  onSelectRun,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onNavigate: (view: ConsoleView) => void
  onOpenSettings: () => void
  onLaunched: (runId: string) => void
  onSelectRun?: (runId: string) => void
}) {
  const { toast } = useToast()
  const startRun = useStartRun()
  const { data: runs } = useRuns()

  const launch = async (repoUrl: string, mode: "REPORT_ONLY" | "AUTO_FIX") => {
    try {
      const res = await startRun.mutateAsync({ repoUrl, mode })
      onOpenChange(false)
      onNavigate("console")
      onLaunched(res.run.id)
      toast({ title: "Run launched", description: `${repoUrl} · ${mode === "AUTO_FIX" ? "auto-fix" : "report-only"} pipeline engaged.` })
    } catch (err) {
      toast({
        title: "Launch failed",
        description: err instanceof Error ? err.message : "Could not start run.",
        variant: "destructive",
      })
    }
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      className="crt-box-glow border border-[var(--border)] bg-[var(--canvas)] p-0 shadow-none sm:max-w-[600px] [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-[0.12em] [&_[cmdk-group-heading]]:text-xs"
    >
      <CommandInput placeholder="type a command or search…" className="text-[13px]" />
      <CommandList className="aegis-feed max-h-[400px] py-1">
        <CommandEmpty className="py-8 text-center text-sm text-zinc-500">No matching command.</CommandEmpty>

        <CommandGroup heading="navigate" className="[&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-bold [&_[cmdk-group-heading]]:text-zinc-500">
          {TAB_ITEMS.map((t, i) => (
            <CommandItem
              key={t.value}
              value={`go ${t.label}`}
              onSelect={() => {
                onNavigate(t.value)
                onOpenChange(false)
              }}
              className="gap-2.5 text-sm text-zinc-300 data-[selected=true]:bg-zinc-900 data-[selected=true]:text-zinc-200"
            >
              <t.icon className="h-4 w-4 text-zinc-400" />
              {t.label}
              <span className="text-xs text-zinc-500">{t.hint}</span>
              <CommandShortcut className="gh-kbd tracking-normal">{i + 1}</CommandShortcut>
            </CommandItem>
          ))}
        </CommandGroup>

        <CommandSeparator className="my-1 bg-zinc-800" />

        <CommandGroup heading="recent runs" className="[&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-bold [&_[cmdk-group-heading]]:text-zinc-500">
          {(runs ?? []).slice(0, 5).map((r) => (
            <CommandItem
              key={r.id}
              value={`switch run ${r.repoName} ${r.id}`}
              onSelect={() => {
                onSelectRun?.(r.id)
                onOpenChange(false)
              }}
              className="gap-2.5 text-sm text-zinc-300 data-[selected=true]:bg-zinc-900 data-[selected=true]:text-zinc-200"
            >
              <History className="h-4 w-4 shrink-0 text-zinc-400" />
              <span className="min-w-0 truncate">
                {r.repoName}
                <span className="block text-xs leading-tight text-zinc-500">
                  {r.mode === "AUTO_FIX" ? "auto-fix" : "report-only"} · {r.status.toLowerCase()} · {r.counts.findings} findings · {relativeTime(r.startedAt)}
                </span>
              </span>
            </CommandItem>
          ))}
        </CommandGroup>

        <CommandSeparator className="my-1 bg-zinc-800" />

        <CommandGroup heading="launch" className="[&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-bold [&_[cmdk-group-heading]]:text-zinc-500">
          {LAUNCH_ITEMS.map((l) => (
            <CommandItem
              key={l.repoUrl}
              value={`run ${l.label}`}
              onSelect={() => void launch(l.repoUrl, l.mode)}
              className="gap-2.5 text-sm text-zinc-300 data-[selected=true]:bg-zinc-900 data-[selected=true]:text-zinc-200"
            >
              {startRun.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin text-zinc-400" />
              ) : (
                <Play className="h-4 w-4 text-emerald-400" />
              )}
              <span>
                {l.label}
                <span className="block text-xs leading-tight text-zinc-500">{l.desc}</span>
              </span>
            </CommandItem>
          ))}
        </CommandGroup>

        <CommandSeparator className="my-1 bg-zinc-800" />

        <CommandGroup heading="configure" className="[&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-bold [&_[cmdk-group-heading]]:text-zinc-500">
          <CommandItem
            value="open settings engine configuration scanner config policy"
            onSelect={() => {
              onOpenSettings()
              onOpenChange(false)
            }}
            className="gap-2.5 text-sm text-zinc-300 data-[selected=true]:bg-zinc-900 data-[selected=true]:text-zinc-200"
          >
            <Settings2 className="h-4 w-4 text-zinc-400" />
            Scanner Config &amp; Policy
            <CommandShortcut className="gh-kbd tracking-normal">settings</CommandShortcut>
          </CommandItem>
        </CommandGroup>
      </CommandList>

      <div className="flex items-center gap-4 border-t border-zinc-800 px-4 py-2.5 text-xs uppercase tracking-[0.08em] text-zinc-500">
        <span className="flex items-center gap-1.5">
          <kbd className="gh-kbd">↑↓</kbd> navigate
        </span>
        <span className="flex items-center gap-1.5">
          <kbd className="gh-kbd">↵</kbd> run
        </span>
        <span className="flex items-center gap-1.5">
          <kbd className="gh-kbd">esc</kbd> close
        </span>
        <span className="ml-auto normal-case tracking-normal">AEGIS v1.0</span>
      </div>
    </CommandDialog>
  )
}
