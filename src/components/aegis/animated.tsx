"use client"

// Shared motion primitives for the AEGIS console — count-up numbers,
// entrance reveals, live pulse dots and sparklines used across every tab.
import { animate, motion } from "framer-motion"
import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { cn } from "@/lib/utils"

/** Easing used across the console — fast start, gentle settle. */
export const EASE_OUT = [0.22, 1, 0.36, 1] as const

/**
 * Animated numeric readout. `format` renders the tweened value;
 * `animateOnMount` counts up from 0 on first appearance (KPI cards).
 */
export function AnimatedNumber({
  value,
  format,
  className,
  duration = 0.7,
  animateOnMount = false,
}: {
  value: number
  format?: (n: number) => string
  className?: string
  duration?: number
  animateOnMount?: boolean
}) {
  const [display, setDisplay] = useState(animateOnMount ? 0 : value)
  const prev = useRef(animateOnMount ? 0 : value)

  useEffect(() => {
    const from = prev.current
    prev.current = value
    if (from === value) return
    const controls = animate(from, value, {
      duration,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (v) => setDisplay(v),
    })
    return () => controls.stop()
  }, [value, duration])

  return <span className={className}>{(format ?? ((n: number) => String(Math.round(n))))(display)}</span>
}

/** Fade-and-rise entrance wrapper with optional stagger delay. */
export function Reveal({
  children,
  delay = 0,
  y = 10,
  className,
  duration = 0.45,
}: {
  children: ReactNode
  delay?: number
  y?: number
  className?: string
  duration?: number
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration, delay, ease: EASE_OUT }}
      className={className}
    >
      {children}
    </motion.div>
  )
}

/** Live status dot with an expanding ping ring. */
export function PulseDot({ className, tone = "emerald" }: { className?: string; tone?: "emerald" | "amber" | "red" | "zinc" | "telemetry" }) {
  const toneBg =
    tone === "emerald"
      ? "bg-emerald-400"
      : tone === "amber"
        ? "bg-amber-400"
        : tone === "red"
          ? "bg-red-400"
          : tone === "telemetry"
            ? "bg-cyan-400"
            : "bg-zinc-500"
  return (
    <span className={cn("relative inline-flex h-2 w-2 rounded-full", toneBg, className)}>
      <span className={cn("absolute inset-0 animate-ping rounded-full opacity-60", toneBg)} style={{ animationDuration: "1.8s" }} />
    </span>
  )
}

/**
 * Tiny inline sparkline — polyline with animated draw-in, soft gradient area
 * and a pulsing head dot. Purely decorative series (use aria-hidden on caller).
 */
export function Sparkline({
  data,
  width = 92,
  height = 28,
  stroke = "#34d399",
  className,
  animateDraw = true,
}: {
  data: number[]
  width?: number
  height?: number
  stroke?: string
  className?: string
  animateDraw?: boolean
}) {
  const gid = useId().replace(/:/g, "")
  const series = data.length > 1 ? data : [0, 0]
  const max = Math.max(...series)
  const min = Math.min(...series)
  const range = max - min || 1
  const stepX = (width - 2) / (series.length - 1)
  const pts = series.map((v, i) => {
    const x = 1 + i * stepX
    const y = height - 3 - ((v - min) / range) * (height - 8)
    return [x, y] as const
  })
  const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ")
  const area = `1,${height - 2} ${line} ${width - 1},${height - 2}`
  const head = pts[pts.length - 1]

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className={cn("overflow-visible", className)}
      style={{ width, height }}
      aria-hidden
    >
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.32" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0" />
        </linearGradient>
      </defs>
      <motion.polygon points={area} fill={`url(#${gid})`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.6, ease: EASE_OUT }} />
      <motion.polyline
        points={line}
        fill="none"
        stroke={stroke}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={animateDraw ? { pathLength: 0 } : false}
        animate={animateDraw ? { pathLength: 1 } : undefined}
        transition={{ duration: 1.1, ease: EASE_OUT }}
      />
      <motion.circle cx={head[0]} cy={head[1]} r="2" fill={stroke} initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ delay: animateDraw ? 1 : 0, type: "spring", stiffness: 420, damping: 18 }} />
    </svg>
  )
}
