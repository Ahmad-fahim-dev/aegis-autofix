# Task 5-a — Mission-control upgrade: live-pipeline.tsx + findings-table.tsx

Agent: AEGIS UI upgrade agent (task ID 5-a)
Scope: ONLY `src/components/aegis/live-pipeline.tsx` and `src/components/aegis/findings-table.tsx`.
No other files touched (verified via `git diff --stat` — other diffs belong to parallel agents).

## What was upgraded

### live-pipeline.tsx
- All functional logic preserved: props signature, event merging/dedup by seq, auto-scroll effect,
  download/exportPdf/openPr handlers, pr/prOpen state, STAGES + stageState math, sealed/streaming logic.
- Stage stepper -> connected pipeline rail: per-cell `relative overflow-hidden rounded-lg border px-2 py-2
  text-center`; active = emerald border + `.aegis-shimmer` overlay + `shadow-[0_0_18px_-6px_rgba(52,211,153,0.45)]`
  + pulsing top dot w/ glow; done = zinc + spring-in BadgeCheck (`initial={{scale:0}}` spring 500/22); idle dim.
  Cells stagger in via `initial={{opacity:0,y:8}}` delay i*0.05.
- Thin emerald progress connector under the row (sm+ only): absolute h-px gradient fill whose width % is
  computed from done-stage count (`doneStageCount / STAGES.length`), smooth width transition.
- Telemetry strip: Metric tiles now render `AnimatedNumber` (numeric values, tabular-nums font-mono);
  cost uses formatCost as tween format; wall-clock animates via formatDuration when sealed, "..." while active.
  Tiles wrapped with `aegis-card-glow` hover.
- Event stream: rows are motion.div (opacity 0/y 6 -> 1/0, 0.3s, EASE_OUT); error rows tinted `bg-red-950/20`;
  CRITICAL_ALERT rows get `border-l-2 border-red-500/60` + red-300 text; seq column emerald-400 for last-5-by-seq
  else zinc-600; header keeps event count (now AnimatedNumber) + streaming/sealed indicator with `PulseDot` when
  active. Auto-scroll and `.aegis-feed/.aegis-fade-scroll` kept.
- Empty state: Terminal icon in dashed emerald circle with breathing glow layer (`aegis-tick` inline keyframe),
  Reveal entrance.
- Report-ready panel: emerald-tinted glass card w/ emerald glow shadow; outline buttons restyled
  (emerald hover accents); "View staged PR" = primary emerald gradient button per design language; Reveal entrance.
- PR modal: hand-rolled fixed overlay replaced with shadcn `Dialog/DialogContent/DialogHeader/DialogTitle`
  (+ sr-only DialogDescription) + `ScrollArea` body + existing Copy PR body button; open/onOpenChange wired to
  prOpen state; openPr unchanged.
- Header chips: borders refined to /80 opacity, fixed the `text-eminc-400` typo -> `text-emerald-400`, Reveal entrance.
- LLM telemetry strip: AnimatedNumber for call counts; tokens/avg-latency kept as formatted strings.

### findings-table.tsx
- Filter semantics preserved EXACTLY (same filtered useMemo incl. status-filter behavior; removed only two
  tautological comparisons inside `status === "ALL"` branch that were always true — provably identical runtime
  behavior — this also fixed a pre-existing TS2367 narrow error). Sort/tools memo unchanged.
- Filter toolbar restyled as glass card: `border-zinc-800 bg-zinc-950/60` select triggers + input.
  Added severity quick-filter pill row ABOVE selects: ALL/CRITICAL/HIGH/MEDIUM/LOW chips with per-severity dot
  (SEVERITY_DOT from bits) + live AnimatedNumber counts (computed from findings prop); clicking sets the same
  `severity` state the Select uses (kept in sync); active pill = severity-tinted bg (ALL = emerald); Reveal stagger.
- Table rows: kept grid layout + expand-on-click; row hover `hover:bg-zinc-900/40`; emerald 2px left-accent bar
  (`scale-y-0 group-hover:scale-y-100`, also visible when open; parent `relative group`).
- Row expansion: `AnimatePresence` + motion.div height 0 -> auto -> 0 (overflow-hidden) wrapping ExpandedFinding.
- ExpandedFinding: ALL data rendering identical (badges, severity-change arrow, CVE badge, description, CodeBlock,
  ConfidenceBar, reasoning, escalation card, verified patch DiffBlocks, attempts + GatePills, failureContext,
  unverified first-edit diff). Containers refined to `border-zinc-800/80 bg-zinc-900/50`; section headers
  `uppercase tracking-widest text-[10px] text-zinc-500`; verified patch card gets emerald glow border+shadow.
  Sections stagger-revealed with Reveal delay steps (0.04 -> 0.22).
- Empty states upgraded (icon in dashed circle + Reveal; no-match state gets hint line).
- "x/y shown" count uses AnimatedNumber.
- Final `export { Button }` kept.

## Shared modules reused (as required)
`AnimatedNumber`, `Reveal`, `PulseDot`, `EASE_OUT` from `./animated`; `STAGES`, `stageState`, `formatCost`,
`formatDuration`, `relativeTime`, `CodeBlock`, `DiffBlock`, `GatePill`, `ConfidenceBar`, `SeverityBadge`,
`StatusBadge`, `ToolBadge`, `SEVERITY_DOT` from `./bits`. shadcn: Button, Badge, Input, Select*, Dialog*, ScrollArea.
framer-motion v12 (`motion`, `AnimatePresence`). No new deps. No blue/indigo. No emojis.

## Verification
- `bun run lint`: 0 errors, 0 warnings in my two files (only 2 pre-existing unused-eslint-disable warnings
  in animated.tsx — another agent's file).
- `bunx tsc --noEmit`: 0 errors in both owned files (page.tsx errors belong to another agent).
- Dev server log: clean compiles, pages render (GET /api/* 200).
