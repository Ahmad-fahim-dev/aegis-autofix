// Phase 1 — Reconnaissance + deterministic coverage ledger
// Mirrors RECONNAISSANCE.md: map entry surfaces, trust boundaries, subsystems and
// attack classes into coverage units whose canonical IDs are percent-encoded per
// RFC 3986 and joined with "::" (validated by the vendored Cloudflare validator).
import type { CoverageUnit, LedgerCheck } from "./types"
import type { RepoFile } from "../types"

// ---------------------------------------------------------------------------
// Canonical reference encoding (mirror of validate-coverage-ledger.cjs rules)
// ---------------------------------------------------------------------------

const VISIBLE_CONTENT = /[^\p{White_Space}\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u
const PATH_FORBIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u

function hasValidUnicodeScalarValues(value: string): boolean {
  let index = 0
  while (index < value.length) {
    const first = value.charCodeAt(index++)
    if (first >= 0xd800 && first <= 0xdbff) {
      if (index >= value.length) return false
      const second = value.charCodeAt(index++)
      if (second < 0xdc00 || second > 0xdfff) return false
    } else if (first >= 0xdc00 && first <= 0xdfff) {
      return false
    }
  }
  return true
}

export function isCanonicalRef(value: string): boolean {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 1024 &&
    value.trim() === value &&
    hasValidUnicodeScalarValues(value) &&
    VISIBLE_CONTENT.test(value) &&
    !PATH_FORBIDDEN.test(value) &&
    value.normalize("NFC") === value
  )
}

export function encodeCanonicalRef(value: string): string {
  let encoded = ""
  for (const byte of Buffer.from(value, "utf8")) {
    const unreserved =
      (byte >= 0x41 && byte <= 0x5a) ||
      (byte >= 0x61 && byte <= 0x7a) ||
      (byte >= 0x30 && byte <= 0x39) ||
      byte === 0x2d ||
      byte === 0x2e ||
      byte === 0x5f ||
      byte === 0x7e
    encoded += unreserved ? String.fromCharCode(byte) : `%${byte.toString(16).toUpperCase().padStart(2, "0")}`
  }
  return encoded
}

export function canonicalCoverageId(refs: { surface: string; boundary: string; subsystem: string; attack_class: string }): string {
  return [refs.surface, refs.boundary, refs.subsystem, refs.attack_class].map((r) => encodeCanonicalRef(r)).join("::")
}

// ---------------------------------------------------------------------------
// Attack classes (ATTACK-CLASSES.md) applicable to web/service/console codebases
// ---------------------------------------------------------------------------

export interface AttackClassInfo {
  /** display + canonical name */
  name: string
  /** ordinary block reference, stable: FILE.md#Exact heading */
  block: string
  /** companion files routed per ATTACK-CLASSES.md routing table */
  companions: string[]
}

export const ATTACK_CLASSES: AttackClassInfo[] = [
  {
    name: "Injection",
    block: "ATTACK-CLASSES.md#Injection",
    companions: ["WEB-PROTOCOL-AND-AUTH.md#Core discipline"],
  },
  {
    name: "Access control",
    block: "ATTACK-CLASSES.md#Access control",
    companions: ["WEB-PROTOCOL-AND-AUTH.md#Core discipline"],
  },
  {
    name: "Resource and file handling",
    block: "ATTACK-CLASSES.md#Resource and file handling",
    companions: ["WEB-PROTOCOL-AND-AUTH.md#Core discipline"],
  },
  {
    name: "Cryptography and secrets",
    block: "ATTACK-CLASSES.md#Cryptography and secrets",
    companions: ["WEB-PROTOCOL-AND-AUTH.md#Core discipline"],
  },
  {
    name: "Business logic",
    block: "ATTACK-CLASSES.md#Business logic",
    companions: ["DATA-ISOLATION-AND-LIFECYCLE.md#Core discipline"],
  },
  {
    name: "Feature abuse and data leakage",
    block: "ATTACK-CLASSES.md#Feature abuse and data leakage",
    companions: ["DATA-ISOLATION-AND-LIFECYCLE.md#Core discipline"],
  },
  {
    name: "Chained vulnerabilities and trust boundaries",
    block: "ATTACK-CLASSES.md#Chained vulnerabilities and trust boundaries",
    companions: ["RESOURCE-EXHAUSTION-AND-AVAILABILITY.md#Core discipline"],
  },
  {
    name: "Obvious things",
    block: "ATTACK-CLASSES.md#Obvious things",
    companions: [],
  },
]

const COMPANION_ROUTING: { when: string; file: string }[] = [
  { when: "AI/LLM tool-calling or prompt assembly surfaces", file: "AI-AND-LLM.md#Core discipline" },
  { when: "browser-side storage, CORS, WebSockets or DOM rendering", file: "CLIENT-SIDE.md#Core discipline" },
  { when: "dependency resolution or CI/release pipelines", file: "SUPPLY-CHAIN-AND-RELEASE.md#Core discipline" },
  { when: "IAM, containers, ingress or runtime configuration", file: "CLOUD-AND-DEPLOYMENT.md#Core discipline" },
  { when: "queues, brokers, pub/sub or custom protocols", file: "PROTOCOLS-RPC-AND-MESSAGING.md#Core discipline" },
]

// ---------------------------------------------------------------------------
// Reconnaissance: entry surfaces, boundaries, subsystems
// ---------------------------------------------------------------------------

export interface EntrySurface {
  /** repository-relative file */
  file: string
  /** route/handler identity, e.g. "src/app/api/runs/route.ts#POST /api/runs" */
  surfaceRef: string
  /** surface kind for companion routing */
  kind: "http-api" | "http-page" | "realtime-socket" | "cli-entry" | "library-boundary"
  /** lines where external/lower-trust input is accepted */
  entryLines: { line: number; desc: string }[]
  /** strongest source-visible control governing the surface */
  boundaryRef: string
  boundaryDesc: string
  subsystem: string
  lines: string[]
}

interface BoundaryControl {
  marker: RegExp
  ref: (file: string) => string
  desc: string
}

// Control markers in priority order — the FIRST marker found in the file is the
// governing boundary for that surface (strongest source-visible control).
const BOUNDARY_CONTROLS: BoundaryControl[] = [
  {
    marker: /safeParse\(|z\.object\(|StartRunSchema|AuditSchema|Schema\s*=\s*z\./,
    ref: (f) => `${f}#zod-input-validation`,
    desc: "Zod schema validation at the entry surface (parse-then-use)",
  },
  {
    marker: /login_required|requires_auth|@auth\b|requireSession|getServerSession|auth\(\)/,
    ref: (f) => `${f}#authentication-check`,
    desc: "Authentication gate before handler logic",
  },
  {
    marker: /x-bridge-token|BRIDGE_TOKEN|timingSafeEqual|verifyHmac/,
    ref: (f) => `${f}#shared-secret-verification`,
    desc: "Shared-secret / timing-safe equality verification of the peer",
  },
  {
    marker: /ALLOWLIST|allowList|allow-list|startsWith\(|isSkippedPath|SAFE_/,
    ref: (f) => `${f}#allowlist-confinement`,
    desc: "Explicit allow-list confinement of untrusted values",
  },
  {
    marker: /encodeURIComponent|encodeURI\(|parameterized|placeholders/i,
    ref: (f) => `${f}#contextual-encoding`,
    desc: "Contextual encoding / parameterization of untrusted values",
  },
  {
    marker: /redactText|maskSecret|redact\(/i,
    ref: (f) => `${f}#secret-redaction`,
    desc: "Secret redaction on persistence/broadcast paths",
  },
]

function findBoundary(file: string, content: string): Pick<BoundaryControl, "ref" | "desc"> {
  for (const control of BOUNDARY_CONTROLS) {
    if (control.marker.test(content)) return control
  }
  return {
    ref: (f) => `${f}#none-source-visible`,
    desc: "No source-visible boundary control at this surface — every accepted value is trusted after shape coercion only",
  }
}

function subsystemOf(path: string): string {
  const parts = path.split("/")
  if (parts.length <= 1) return parts[0] || "root"
  if (parts[0] === "src") return parts.slice(0, 3).join("/")
  return parts.slice(0, 2).join("/")
}

/** Reconnaissance agents 1a-1c: entry surfaces where lower-trust input enters. */
export function reconnaissance(files: RepoFile[]): { surfaces: EntrySurface[]; outOfScope: { path: string; reason: string }[] } {
  const surfaces: EntrySurface[] = []
  const outOfScope: { path: string; reason: string }[] = []

  for (const f of files) {
    const boundary = findBoundary(f.path, f.content)

    // Next.js route handlers / API routes
    if (/^src\/app\/.*route\.tsx?$/.test(f.path) || /\/route\.tsx?$/.test(f.path)) {
      const methods = [...f.content.matchAll(/export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g)]
      const entryLines = methods.length
        ? methods.map((m) => ({ line: lineOf(f.lines, m.index ?? 0), desc: `exported ${m[1]} handler accepts the raw request` }))
        : lookForEntries(f)
      const routePath = f.path.replace(/\/route\.tsx?$/, "")
      for (const m of methods) {
        surfaces.push({
          file: f.path,
          surfaceRef: `${f.path}#${m[1]} /${routePath.replace(/^src\/app/, "")}`,
          kind: "http-api",
          entryLines: [{ line: lineOf(f.lines, m.index ?? 0), desc: `exported ${m[1]} handler accepts the raw request` }],
          boundaryRef: boundary.ref(f.path),
          boundaryDesc: boundary.desc,
          subsystem: subsystemOf(f.path),
          lines: f.lines,
        })
      }
      if (methods.length === 0) {
        surfaces.push({
          file: f.path,
          surfaceRef: `${f.path}#route module`,
          kind: "http-api",
          entryLines: entryLines.length ? entryLines : [{ line: 1, desc: "route module boundary" }],
          boundaryRef: boundary.ref(f.path),
          boundaryDesc: boundary.desc,
          subsystem: subsystemOf(f.path),
          lines: f.lines,
        })
      }
      continue
    }

    // Flask/route-decorated Python surfaces
    if (f.path.endsWith(".py")) {
      const routes = [...f.content.matchAll(/@(?:app|blueprint|\w+)\.route\(\s*["']([^"']*)["'][^)]*\)/g)]
      if (routes.length > 0) {
        for (const r of routes) {
          surfaces.push({
            file: f.path,
            surfaceRef: `${f.path}#@${r[1]}`,
            kind: "http-api",
            entryLines: [{ line: lineOf(f.lines, r.index ?? 0), desc: `Flask route accepts request input at ${r[1]}` }],
            boundaryRef: boundary.ref(f.path),
            boundaryDesc: boundary.desc,
            subsystem: subsystemOf(f.path),
            lines: f.lines,
          })
        }
        continue
      }
    }

    // Socket.io server surfaces
    if (/socket\.on\(|io\.on\(/.test(f.content) && !f.path.endsWith(".md")) {
      const handlers = [...f.content.matchAll(/(?:socket|io)\.on\(\s*["']([^"']+)["']/g)]
      if (handlers.length > 0) {
        for (const h of handlers) {
          surfaces.push({
            file: f.path,
            surfaceRef: `${f.path}#socket.on(${h[1]})`,
            kind: "realtime-socket",
            entryLines: [{ line: lineOf(f.lines, h.index ?? 0), desc: `socket.io event handler accepts the client payload of "${h[1]}"` }],
            boundaryRef: boundary.ref(f.path),
            boundaryDesc: boundary.desc,
            subsystem: subsystemOf(f.path),
            lines: f.lines,
          })
        }
        continue
      }
    }

    // CLI / script entry points with argv or env reads
    if (/process\.argv|os\.environ|process\.env\./.test(f.content) && /\.(ts|js|py|sh|cjs|mjs)$/.test(f.path)) {
      surfaces.push({
        file: f.path,
        surfaceRef: `${f.path}#process-input`,
        kind: "cli-entry",
        entryLines: [{ line: 1, desc: "process/CLI entry point reads environment or argv input" }],
        boundaryRef: boundary.ref(f.path),
        boundaryDesc: boundary.desc,
        subsystem: subsystemOf(f.path),
        lines: f.lines,
      })
      continue
    }

    // Library/config boundary surfaces: files that are not network entry points
    // themselves but define security-relevant controls or credentials consumed by
    // the entry surfaces (auth, session, token, secret, crypto, config, middleware)
    if (isSecurityRelevantModule(f)) {
      surfaces.push({
        file: f.path,
        surfaceRef: `${f.path}#library-boundary`,
        kind: "library-boundary",
        entryLines: lookForEntries(f).length ? lookForEntries(f) : [{ line: 1, desc: "module defines security-relevant values or controls consumed by entry surfaces" }],
        boundaryRef: boundary.ref(f.path),
        boundaryDesc: boundary.desc,
        subsystem: subsystemOf(f.path),
        lines: f.lines,
      })
      continue
    }
  }

  return { surfaces, outOfScope }
}

function isSecurityRelevantModule(f: RepoFile): boolean {
  if (f.path.endsWith(".md")) return false
  const nameMatch = /auth|token|secret|crypto|password|session|permission|admin|config|settings|credential|key|policy|sandbox|middleware|redact/i.test(
    f.path.split("/").pop() ?? "",
  )
  const contentMatch = /hashlib\.|random\.|secrets\b|api[_-]?key|secret|password|credential|jwt|token|\bos\.environ\b|process\.env\.[A-Z_]{4,}/i.test(f.content)
  return nameMatch || contentMatch
}

function lookForEntries(f: RepoFile): { line: number; desc: string }[] {
  const hits: { line: number; desc: string }[] = []
  f.lines.forEach((l, i) => {
    if (/req\.json\(|req\.body|searchParams|request\.(args|form|values|json|data|files)/.test(l)) {
      hits.push({ line: i + 1, desc: "request-derived input" })
    }
  })
  return hits.slice(0, 8)
}

function lineOf(lines: string[], charIndex: number): number {
  let acc = 0
  for (let i = 0; i < lines.length; i++) {
    acc += lines[i].length + 1
    if (charIndex < acc) return i + 1
  }
  return 1
}

// ---------------------------------------------------------------------------
// Deterministic coverage ledger
// ---------------------------------------------------------------------------

export function buildCoverageLedger(files: RepoFile[]): { ledger: CoverageUnit[]; surfaces: EntrySurface[] } {
  const { surfaces } = reconnaissance(files)
  const units: CoverageUnit[] = []

  for (const surface of surfaces) {
    for (const attackClass of ATTACK_CLASSES) {
      const refs = {
        surface: surface.surfaceRef,
        boundary: surface.boundaryRef,
        subsystem: surface.subsystem,
        attack_class: attackClass.block,
      }
      units.push({
        coverage_id: canonicalCoverageId(refs),
        canonical_refs: refs,
        surface: surface.surfaceRef,
        boundary: surface.boundaryRef,
        subsystem: surface.subsystem,
        attack_class: attackClass.name,
        starting_paths: [surface.file],
        ordinary_attack_class_block: attackClass.block,
        selected_companion_blocks: [
          ...attackClass.companions,
          ...COMPANION_ROUTING.filter((c) => routeCompanionApplies(c.when, surface)).map((c) => c.file),
        ],
        excluded_blocks: ATTACK_CLASSES.filter((a) => a.block !== attackClass.block).map((a) => ({
          block: a.block,
          reason: `attack class not assigned to this unit in this pass; covered by sibling units of the same surface when their class matches`,
        })),
        prior_status: "none",
        attempts: [],
        wave: 1,
        status: "planned",
        agent_id: null,
        reviewed_paths: [],
        local_checks: [],
        result_fingerprints: [],
        unresolved: [],
      })
    }
  }

  // deterministic: deduplicate identical semantic tuples, then sort
  // lexicographically by coverage_id (validator rejects unsorted + duplicates)
  const byId = new Map<string, CoverageUnit>()
  for (const u of units) {
    if (!byId.has(u.coverage_id)) byId.set(u.coverage_id, u)
  }
  const deduped = [...byId.values()]
  deduped.sort((a, b) => (a.coverage_id < b.coverage_id ? -1 : a.coverage_id > b.coverage_id ? 1 : 0))
  return { ledger: deduped, surfaces }
}

function routeCompanionApplies(when: string, surface: EntrySurface): boolean {
  switch (when) {
    case "AI/LLM tool-calling or prompt assembly surfaces":
      return /groq|llm|prompt|chat\.completions|z-ai/i.test(surface.lines.join("\n"))
    case "browser-side storage, CORS, WebSockets or DOM rendering":
      return surface.kind === "realtime-socket" || /cors|WebSocket|innerHTML|localStorage/i.test(surface.lines.join("\n"))
    case "dependency resolution or CI/release pipelines":
      return /package\.json|lockfile|\.github\/workflows/i.test(surface.file)
    case "IAM, containers, ingress or runtime configuration":
      return /Caddyfile|docker|compose|k8s|iam/i.test(surface.file)
    case "queues, brokers, pub/sub or custom protocols":
      return /queue|broker|pub.?sub|kafka|rabbit/i.test(surface.lines.join("\n"))
    default:
      return false
  }
}

/** Utility for hunters: mark a unit covered with source-only evidence. */
export function coverUnit(unit: CoverageUnit, hunterId: string, invariant: string, result: string): void {
  const check: LedgerCheck = {
    agent_id: hunterId,
    reviewed_paths: unit.starting_paths,
    invariant,
    method: "source",
    result,
    artifact: null,
  }
  unit.status = "covered"
  unit.agent_id = hunterId
  unit.reviewed_paths = [...unit.starting_paths]
  unit.local_checks = [check]
  unit.result_fingerprints = []
  unit.unresolved = []
}

/** Utility for hunters: mark a unit candidate with the finding fingerprint. */
export function candidateUnit(unit: CoverageUnit, hunterId: string, fingerprint: string, invariant: string, result: string): void {
  const check: LedgerCheck = {
    agent_id: hunterId,
    reviewed_paths: unit.starting_paths,
    invariant,
    method: "source",
    result,
    artifact: null,
  }
  unit.status = "candidate"
  unit.agent_id = hunterId
  unit.reviewed_paths = [...unit.starting_paths]
  unit.local_checks = [check]
  unit.result_fingerprints = [fingerprint]
  unit.unresolved = []
}

/** Phase 3 verifier evidence attaches alongside hunter evidence (independent owner). */
export function attachVerifierCheck(unit: CoverageUnit, verifierId: string, invariant: string, result: string): void {
  const check: LedgerCheck = {
    agent_id: verifierId,
    reviewed_paths: unit.starting_paths,
    invariant,
    method: "source",
    result,
    artifact: null,
  }
  unit.local_checks.push(check)
  unit.reviewed_paths = [...new Set([...unit.reviewed_paths, ...unit.starting_paths])]
}
