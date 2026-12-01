"use client"

// Run launcher — repo URL, mode selection (report-only / auto-fix), budgets display.
// Paste-to-audit: pasting a valid repo URL auto-starts the detailed audit run.
import { useRef, useState } from "react"
import { motion } from "framer-motion"
import { AlertTriangle, FlaskConical, Github, Loader2, Play, ShieldCheck, Zap } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"
import type { ClipboardEvent } from "react"
import { EASE_OUT, Reveal } from "./animated"
import { MicroBadge, PanelHeader, StatusDot } from "./bits"
import { useStartRun } from "./api"
import type { RunSummary, SettingsDTO } from "./types"

const SAMPLES = [
  {
    id: "sample://vuln-blog",
    name: "vuln-blog",
    desc: "Flask sample with ~30 planted issues: secrets, SQLi, cmd injection, pickle, CVE pins",
  },
  {
    id: "sample://clean-service",
    name: "clean-service",
    desc: "Mostly-clean payments service: 3 residual hygiene findings + 1 documented false positive",
  },
]

/** Accepts a bare github.com/owner/repo paste and normalizes it to the canonical https form. */
function normalizeRepoInput(raw: string): string {
  const t = raw.trim()
  if (t.startsWith("sample://")) return t
  const stripped = t.replace(/\.git$/, "").replace(/\/+$/, "")
  const bare = stripped.replace(/^https:\/\//, "").replace(/^www\./, "")
  if (/^github\.com\//i.test(bare)) return `https://${bare}`
  return stripped.startsWith("https://") ? stripped : t
}

function isValidRepoInput(url: string): boolean {
  const t = url.trim()
  if (t.startsWith("sample://")) return true
  return /^https:\/\/(www\.)?github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/?$/.test(t)
}

export function RunLauncher({
  activeRunId,
  onSelectRun,
  settings,
}: {
  activeRunId: string | null
  onSelectRun: (id: string) => void
  settings: SettingsDTO | undefined
  runs: RunSummary[]
}) {
  const [repoUrl, setRepoUrl] = useState("sample://vuln-blog")
  const [mode, setMode] = useState<"REPORT_ONLY" | "AUTO_FIX">("AUTO_FIX")
  const [autoStart, setAutoStart] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const startRun = useStartRun()
  const launchingRef = useRef(false)

  const valid = isValidRepoInput(repoUrl)

  const launch = async (urlOverride?: string) => {
    if (launchingRef.current) return
    const target = (urlOverride ?? repoUrl).trim()
    setError(null)
    if (!isValidRepoInput(target)) {
      setError("Enter a GitHub repo URL (https://github.com/owner/repo) or pick a bundled sample repo.")
      return
    }
    launchingRef.current = true
    try {
      const res = await startRun.mutateAsync({ repoUrl: target, mode })
      onSelectRun(res.run.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start run")
    } finally {
      launchingRef.current = false
    }
  }

  // Paste-to-audit: the moment a repo URL lands in the field, the detailed audit starts.
  const onPasteUrl = (e: ClipboardEvent<HTMLInputElement>) => {
    const pasted = (e.clipboardData.getData("text") || "").trim()
    if (!pasted || !autoStart || startRun.isPending) return
    const candidate = normalizeRepoInput(pasted)
    if (!isValidRepoInput(candidate)) return // partial/invalid paste: just fill the field
    e.preventDefault() // a full repo URL paste replaces the field wholesale
    setRepoUrl(candidate)
    setError(null)
    // small delay so the field visibly settles before the run kicks off
    window.setTimeout(() => void launch(candidate), 350)
  }

  return (
    <Reveal className="gh-box overflow-hidden">
      <PanelHeader
        icon={Play}
        title="Launch a run"
        right={
          <>
            {activeRunId && (
              <MicroBadge variant="pass">
                <StatusDot tone="pass" pulse />
                streaming
              </MicroBadge>
            )}
            <MicroBadge variant="neutral">v1.0</MicroBadge>
          </>
        }
      />

      <div className="space-y-4 p-4 sm:p-5">
        <div className="space-y-1.5">
          <Label htmlFor="repo-url" className="text-sm font-medium text-zinc-200">
            Git repository URL
          </Label>
          <input
            id="repo-url"
            value={repoUrl}
            onChange={(e) => {
              setRepoUrl(e.target.value)
              setError(null)
            }}
            onPaste={onPasteUrl}
            onKeyDown={(e) => e.key === "Enter" && launch()}
            placeholder="https://github.com/owner/repo"
            className="gh-input w-full font-mono"
          />
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs leading-relaxed text-zinc-500">
              {valid
                ? "Paste a repo URL \u2014 the audit starts instantly, cloned at a pinned commit."
                : "Paste a GitHub URL (github.com/owner/repo) to auto-start, or pick a bundled sample."}
            </p>
            <div className="flex shrink-0 items-center gap-1.5">
              <Label htmlFor="auto-start" className="cursor-pointer text-xs font-normal text-zinc-500">
                auto-start
              </Label>
              <Switch id="auto-start" checked={autoStart} onCheckedChange={setAutoStart} aria-label="Auto-start audit when a repo URL is pasted" />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {SAMPLES.map((s, i) => (
            <Reveal key={s.id} delay={0.08 + i * 0.06} y={6} className="inline-flex">
              <button
                type="button"
                title={s.desc}
                onClick={() => {
                  setRepoUrl(s.id)
                  setError(null)
                }}
                className={cn(
                  "cursor-pointer transition-[filter] hover:brightness-110",
                  repoUrl === s.id ? "gh-label gh-label-accent" : "gh-label gh-label-neutral",
                )}
              >
                <FlaskConical className="h-3 w-3" />
                {s.name}
              </button>
            </Reveal>
          ))}
          <Reveal delay={0.08 + SAMPLES.length * 0.06} y={6} className="inline-flex">
            <span className="gh-label gh-label-neutral">
              <Github className="h-3 w-3" />
              any public GitHub repo
            </span>
          </Reveal>
        </div>

        <div>
          <Label className="text-sm font-medium text-zinc-200">Mode (chosen at run time)</Label>
          <div className="mt-1.5 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setMode("REPORT_ONLY")}
              className={cn(
                "gh-btn gh-btn-sm",
                mode === "REPORT_ONLY"
                  ? "border-zinc-700! bg-zinc-900! font-semibold! text-zinc-200!"
                  : "text-zinc-500!",
              )}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              Report-only
            </button>
            <button
              type="button"
              onClick={() => setMode("AUTO_FIX")}
              className={cn(
                "gh-btn gh-btn-sm",
                mode === "AUTO_FIX"
                  ? "border-zinc-700! bg-zinc-900! font-semibold! text-zinc-200!"
                  : "text-zinc-500!",
              )}
            >
              <Zap className="h-3.5 w-3.5" />
              Auto-fix + verification
            </button>
          </div>
          <p className="mt-1.5 text-xs leading-snug text-zinc-500">
            {mode === "REPORT_ONLY"
              ? "Full report, no remediation. Decision gate routes straight to reporting."
              : "Sandbox-verified fixes staged as one PR. Never merges; human review is final."}
          </p>
        </div>

        <Reveal delay={0.18} y={6}>
          <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-zinc-800 px-3 py-2.5">
            <span className="mr-1 text-xs font-medium text-zinc-500">Budgets</span>
            <span className="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-500">
              attempts/finding <span className="tabular-nums text-zinc-300">{settings?.budgets.maxAttemptsPerFinding ?? 3}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-500">
              cost ≤ <span className="tabular-nums text-emerald-400">${settings?.budgets.costCeilingUsd ?? 0.75}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-500">
              wall-clock ≤ <span className="tabular-nums text-zinc-300">{settings?.budgets.wallClockCeilingMin ?? 15}m</span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-500">
              protected paths: <span className="tabular-nums text-zinc-300">{settings?.protectedPaths.length ?? 4}</span>
            </span>
          </div>
        </Reveal>

        {error && (
          <motion.div
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2, ease: EASE_OUT }}
            className="flex items-start gap-2 rounded-md border border-red-500/40 bg-red-500/10 p-3 text-sm leading-relaxed text-red-400"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
            <span>{error}</span>
          </motion.div>
        )}

        <Button onClick={() => void launch()} disabled={startRun.isPending} className={cn("w-full", !valid && "opacity-60")}>
          {startRun.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
          Run
        </Button>
      </div>
      {activeRunId && <input type="hidden" value={activeRunId} readOnly />}
    </Reveal>
  )
}
