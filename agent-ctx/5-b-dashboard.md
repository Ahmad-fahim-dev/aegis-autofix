# Task 5-b — Dashboard visual upgrade (agent: dashboard)

## Scope / file changed
- ONLY file rewritten: `src/components/aegis/dashboard.tsx` (per task constraints; no other file touched, no new deps).
- Verification: `bun run lint` => 0 errors (2 pre-existing warnings in `animated.tsx`, not my file). `tsc --noEmit` => no errors in dashboard.tsx. Dev server hot-recompiled cleanly (dev.log: "Compiled" OK, no errors).

## Key upgrades
1. Loading state: replaced dashed box with a responsive grid of 6 skeleton KPI tiles
   (`animate-pulse` icon-well + label bar + value bar + progress bar) inside the standard
   card border style; `role="status" aria-label="Loading dashboard telemetry"`.
2. `KpiCard` now takes numeric `value` + optional `format` so `AnimatedNumber` can count up
   (`animateOnMount duration={0.9}`); rendered outputs identical to before:
   - auto-fix / suppression: `(n)=>`${n.toFixed(0)}%``
   - regression: `(n)=>`${n.toFixed(1)}%``
   - time-to-report: `formatDuration` on raw ms
   - cost: `formatCost`
   - repos: default integer format
   - `Reveal` entrance, delay = index * 0.05; value `font-mono text-xl font-bold tabular-nums`
     emerald-300/amber-300 by `good`; progress bar is `motion.div initial={{width:0}} animate={{width:pct%}}`
     (0.8s, EASE_OUT) keeping the original 2..100 clamp, good bar has emerald glow shadow;
     lucide icon in a 7x7 icon well (`rounded-lg border border-zinc-800 bg-zinc-950/70`,
     emerald-400 when good / zinc-400 otherwise); card is `aegis-card-glow rounded-xl
     border-zinc-800/80 bg-zinc-900/50 p-4 backdrop-blur-sm`; target/hint text kept.
3. Leading indicators: `aegis-glass` strip with TrendingUp + PulseDot header chip; every
   indicator is a chip (zinc-500 label + `font-mono tabular-nums` value via AnimatedNumber,
   degraded count keeps amber-300); all numbers/text preserved; Reveal delay 0.3.
4. Chart cards: recharts configs byte-identical (same data, AXIS/GRID/TOOLTIP_STYLE,
   SEVERITY_FILL, margins, fills, legend, violet duration Line stroke kept); each ChartCard
   wrapped in `Reveal` with 0.06 stagger steps (0.36/0.42/0.48/0.54); title row has emerald
   Activity icon in icon well; ResponsiveContainer heights kept (200/200/220/220).
5. Totals: rows now `[label, number|string]`; numeric values render `AnimatedNumber
   animateOnMount duration={0.8}` tabular-nums; "tokens in/out" stays a string; icon wells:
   Runs=Activity, Findings=FileSearch, Remediation=Wrench, Model layer=Cpu; Reveal stagger
   0.6 + index*0.04.
6. Layout kept responsive: KPI grid `sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6`, charts
   `lg:grid-cols-2`, totals `sm:grid-cols-2 lg:grid-cols-4`, page `space-y-4`; `h-full` on
   Reveal/card wrappers for equal-height rows.

## Conventions for other agents (to stay consistent)
- Shared `IconWell` is defined locally in dashboard.tsx: `h-7 w-7 rounded-lg border-zinc-800
  bg-zinc-950/70` with a `h-4 w-4` lucide icon (emerald-400 / zinc-400).
- Entrance delay ladder: KPIs index*0.05 (0-0.25) -> indicators 0.3 -> charts 0.36+0.06*i ->
  totals 0.6+0.04*i.
- Card recipe: `aegis-card-glow rounded-xl border border-zinc-800/80 bg-zinc-900/50 p-4
  backdrop-blur-sm`. Numbers: `font-mono tabular-nums`.

## Flag for animated.tsx owner (task 5-a / shell agent) — NOT touched by me
`AnimatedNumber` with `animateOnMount`: `useState(animateOnMount ? 0 : value)` is paired with
`useRef(value)`, so on mount `from === value` and the tween early-returns; for a constant
value the display can remain stuck at 0 (also affects page.tsx TelemetryTile). Suggested fix
in animated.tsx: initialize `useRef(animateOnMount ? 0 : value)`. My dashboard (and the shell
tiles) light up correctly the moment this lands. I was instructed to consume the documented
contract, so dashboard.tsx already uses `animateOnMount` per spec.
