# Task 5-c — Mission-control polish: run-launcher / escalation-queue / report-center / settings-dialog

Agent: 5-c (visual polish pass on four AEGIS console components)

## Scope (files owned — ONLY these touched)
1. `src/components/aegis/run-launcher.tsx`
2. `src/components/aegis/escalation-queue.tsx`
3. `src/components/aegis/report-center.tsx`
4. `src/components/aegis/settings-dialog.tsx`

Untouched by design: globals.css, page.tsx, bits.tsx, animated.tsx, command-palette.tsx, api.ts, types.ts,
realtime.ts, live-pipeline.tsx, findings-table.tsx, dashboard.tsx, src/components/ui/**, src/app/**.

## Shared design tokens observed from the already-upgraded shell
- Cards: `rounded-xl border border-zinc-800/80 bg-zinc-900/50 backdrop-blur-sm` + optional `aegis-card-glow`.
- Primary buttons: `bg-gradient-to-b from-emerald-500 to-emerald-600 text-white hover:from-emerald-400
  hover:to-emerald-500 shadow-lg shadow-emerald-900/40`.
- Motion helpers from `./animated`: `Reveal` (fade+rise, `EASE_OUT = [0.22, 1, 0.36, 1]`), `AnimatedNumber`
  (props: value, format?, className?, duration?, animateOnMount?), `PulseDot` (tone emerald|amber|red|zinc).
- `./bits` exports: `formatCost, formatDuration, relativeTime, SeverityBadge, CodeBlock (hover copy), StatusBadge`.
- Global CSS classes: `.aegis-card-glow`, `.aegis-shimmer`, `.aegis-glass`, `.aegis-fade-scroll`, `.aegis-feed`.
- framer-motion v12 via `import { AnimatePresence, motion } from "framer-motion"`; lucide-react 0.525
  (CircleCheck / CircleX canonical, CheckCircle2 / XCircle aliases also present).

## Functional invariants preserved (verified by reading current code before rewrite)
- run-launcher: props signature incl. unused `runs: RunSummary[]`; `SAMPLES` fixtures; validation regex
  `^https:\/\/(www\.)?github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/?$`; `useStartRun().mutateAsync` flow;
  hidden `activeRunId` input; Enter-key launch.
- escalation-queue: `REASON_LABELS`; `useEscalations` / `useResolveEscalation`; `act()` busy+toast logic with
  4s timeout; expand/collapse per-card; attempt history rendering identical (verified rows keep emerald text +
  get `border-l-2 border-l-emerald-600/60`).
- report-center: run selection + `fetchReport` / `fetchPrPayload` / `printReportHtml` effects with cancel flag;
  md/html blob download naming; ALL Markdown component overrides kept verbatim; view toggle state `REPORT|PR`.
- settings-dialog: controlled props pattern `open?: boolean; onOpenChange?: (open:boolean)=>void` with
  `internalOpen` fallback (NOT touched); budget clamp math (1..5 attempts, 0.01..50 cost, 1..120 min);
  protectedPaths split/trim/filter/slice(0,12); `testGroq` flow.

## Status — COMPLETE
- [x] Read all four files + deps (animated.tsx, bits.tsx, types.ts, globals.css classes, live-pipeline.tsx reference)
- [x] run-launcher.tsx rewritten
- [x] escalation-queue.tsx rewritten
- [x] report-center.tsx rewritten
- [x] settings-dialog.tsx rewritten
- [x] `bun run lint` → 0 errors / 0 warnings in my files (only 2 pre-existing unused-eslint-disable warnings in
  animated.tsx, owned by another agent — untouched).
- [x] `bunx tsc --noEmit` → zero errors attributable to my four files (remaining TS errors live in page.tsx,
  findings-table.tsx, examples/, mini-services/, skills/ — all owned by other agents / outside scope).
- [x] dev.log tail: `✓ Compiled` repeatedly, all API routes 200 — hot reload healthy.

## Key upgrades delivered
- run-launcher: glass card + aegis-card-glow + Reveal entrance; emerald icon-well header; input styled
  `border-zinc-800 bg-zinc-950/60 focus-visible:ring-emerald-500/40`; Run button = emerald gradient primary with
  ArrowRight 2px hover nudge (`group-hover/btn:translate-x-0.5`); sample chips = emerald glow when selected,
  FlaskConical icons, Reveal stagger (0.06s steps); mode cards with icon wells (ShieldCheck emerald / Zap amber),
  emerald border + `shadow-[0_0_18px_-6px_rgba(52,211,153,0.45)]` on selection, hover lift
  (`hover:-translate-y-0.5`), sliding check indicator via `motion.div layoutId="mode-selector"`; budgets strip =
  aegis-glass sub-card with per-budget chips (`font-mono tabular-nums`); error box = red glass + icon well + motion
  fade-in.
- escalation-queue: glass header strip w/ amber icon well + depth chip (AnimatedNumber) + oldest-open chip
  (`font-mono tabular-nums`); toast = AnimatePresence slide-in chip (x:12 → 0); cards Reveal-staggered
  (i * 0.05), OPEN = amber tint + aegis-card-glow + pulsing amber dot (PulseDot) in status badge, resolved dimmed;
  Approve = gradient primary / Reject = outline, both `active:scale-95` tap; evidence expands via AnimatePresence
  height 0→auto with EASE_OUT; verified attempt rows keep emerald result text + `border-l-2
  border-l-emerald-600/60`; loading + empty states with dashed-circle icons.
- report-center: glass toolbar (Reveal) w/ mono run-meta chips; Report/Staged-PR toggle = two buttons with
  `motion.span layoutId="report-view-toggle"` emerald gradient pill sliding between them; .md/.html = outline
  glass, PDF = gradient primary; report container = glass card + Reveal (keyed remount per view switch); Markdown
  overrides untouched verbatim; PR view = glass card w/ GitBranch icon well, `aegis-feed` scrollable pre (same
  classes), copy button with 1.6s Check/"Copied" feedback; empty + loading states with dashed-circle icons.
- settings-dialog: controlled-props pattern untouched; DialogContent glass
  (`border-zinc-800/90 bg-zinc-950/95 shadow-2xl backdrop-blur-xl sm:max-w-lg`); header emerald icon well; all
  inputs/select/textarea `border-zinc-800 bg-zinc-950/60 font-mono focus-visible:ring-emerald-500/40`; test result
  box emerald/red glass tints with CircleCheck/CircleX icons; Save = gradient primary, Cancel = outline,
  `active:scale-95`; budget grid keeps 3-col layout with micro uppercase labels.
