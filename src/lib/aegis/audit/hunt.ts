// Phase 2 — Coverage-led hunting waves (HUNTING.md + ATTACK-CLASSES.md)
// Deterministic source-first hunters assigned from the coverage ledger. Each
// hunter examines its unit's surface file, builds entry->sink traces, and runs
// a bounded local reproduction (string composition / path resolution) that
// demonstrates attacker control of the sink input — never executing target code.
import path from "path"
import type { AuditCandidate, CoverageUnit, TraceStep } from "./types"
import type { RepoFile } from "../types"
import { extractFunctionBlocks, type FunctionBlock } from "../drivers/shared"

// ---------------------------------------------------------------------------
// JS/TS function blocks (the shared extractor is Python-def only)
// ---------------------------------------------------------------------------

export function extractJsBlocks(lines: string[]): FunctionBlock[] {
  const blocks: FunctionBlock[] = []
  const re = /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)?\s*[(:=]|=>\s*\{/
  for (let i = 0; i < lines.length; i++) {
    if (!re.test(lines[i])) continue
    const nameMatch = lines[i].match(/function\s*\*?\s*([A-Za-z_$][\w$]*)/)
    let depth = 0
    let j = i
    let opened = false
    while (j < lines.length) {
      for (const ch of lines[j]) {
        if (ch === "{") {
          depth++
          opened = true
        } else if (ch === "}") depth--
      }
      if (opened && depth <= 0 && j > i) break
      j++
      if (j - i > 120) break
    }
    blocks.push({
      name: nameMatch?.[1] ?? `<handler@${i + 1}>`,
      startLine: i + 1,
      endLine: Math.min(j + 1, lines.length),
      lines: lines.slice(i, j + 1),
    })
    i = j
  }
  return blocks
}

function blocksFor(file: RepoFile): FunctionBlock[] {
  return file.path.endsWith(".py") ? extractFunctionBlocks(file.lines) : extractJsBlocks(file.lines)
}

// ---------------------------------------------------------------------------
// Taint model: sources (lower-trust input) and sinks per attack class
// ---------------------------------------------------------------------------

const PY_SOURCE = /([A-Za-z_]\w*)\s*=\s*(?:request\.(?:args|form|values|json|data|files)(?:\.get\([^)]*\))?|request\.get_json\(\s*\)?)/
const PY_SOURCE_DIRECT = /request\.(?:args|form|values|json|data|files)\.get\(/
const JS_SOURCE =
  /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:await\s+)?(?:req\.json\(\)|req\.body|body|payload|searchParams\??\.\w+\([^)]*\)|params\??\.\w+|event\.\w+|data)\b/
const JS_DESTRUCTURE =
  /(?:const|let|var)\s+\{\s*([A-Za-z_$][\w$]*(?:\s*,\s*[A-Za-z_$][\w$]*)*)\s*\}\s*=\s*(?:await\s+)?(?:req\.json\(\)|req\.body|body|payload|searchParams|params|event|data)\b/
const PY_ROUTE_DECORATOR = /@(?:app|blueprint|\w+)\.route\(/
const PY_DEF_ARGS = /^\s*def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*:?/

interface SinkPattern {
  kind: "injection" | "shell" | "xss" | "ssrf" | "redirect" | "file" | "deserialization"
  /** finds the sink line and captures the tainted argument expression */
  test: RegExp
  sinkLabel: string
  payload: string
  /** local reproduction: how the sink input composes with the payload (null = not locally reproducible) */
  compose: ((sinkLine: string, taint: string, payload: string) => { composed: string; observed: string } | null) | null
}

// ---------------------------------------------------------------------------
// Hunters
// ---------------------------------------------------------------------------

interface HunterContext {
  file: RepoFile
  unit: CoverageUnit
  hunterId: string
}

function hunterResult(unit: CoverageUnit, hunterId: string, result: string): void {
  // covered with source evidence when nothing fired
  unit.status = "covered"
  unit.agent_id = hunterId
  unit.reviewed_paths = [...unit.starting_paths]
  unit.local_checks = [
    {
      agent_id: hunterId,
      reviewed_paths: [...unit.starting_paths],
      invariant: `${unit.attack_class}: no violation of a trust boundary at ${unit.surface}`,
      method: "source" as const,
      result,
      artifact: null,
    },
  ]
  unit.result_fingerprints = []
  unit.unresolved = []
}

function makeCandidate(
  ctx: HunterContext,
  o: {
    slug: string
    title: string
    description: string
    claimedRootCause: string
    trace: TraceStep[]
    evidence: { file: string; line: number; description: string }[]
    severity: AuditCandidate["proposedSeverity"]
    localReproduction: AuditCandidate["localReproduction"]
    remediationStrategy: string
    reproMethod: "source" | "local"
    deploymentBlocker?: AuditCandidate["deploymentBlocker"]
  },
): AuditCandidate {
  const fingerprint = `audit:${o.slug}:${ctx.file.path}:${o.trace[o.trace.length - 1].line}`
  // mark the unit as candidate (owner: this hunter; evidence: this check)
  ctx.unit.status = "candidate"
  ctx.unit.agent_id = ctx.hunterId
  if (!ctx.unit.result_fingerprints.includes(fingerprint)) ctx.unit.result_fingerprints.push(fingerprint)
  const firstCheck = ctx.unit.local_checks.find((c) => c.agent_id === ctx.hunterId)
  if (!firstCheck) {
    ctx.unit.local_checks = [
      {
        agent_id: ctx.hunterId,
        reviewed_paths: [...ctx.unit.starting_paths],
        invariant: `${ctx.unit.attack_class}: trust boundary crossed at ${ctx.unit.surface}`,
        method: o.reproMethod,
        result: o.localReproduction.observed.slice(0, 4000),
        artifact: null, // runner promotes the reproduction artifact and rewrites this
      },
    ]
  }
  ctx.unit.reviewed_paths = [...ctx.unit.starting_paths]
  return {
    fingerprint,
    attackClass: ctx.unit.attack_class,
    title: o.title,
    description: o.description,
    claimedRootCause: o.claimedRootCause,
    trace: o.trace,
    evidence: o.evidence,
    coverageId: ctx.unit.coverage_id,
    reviewedPaths: [...ctx.unit.starting_paths],
    proposedSeverity: o.severity,
    localReproduction: o.localReproduction,
    remediationStrategy: o.remediationStrategy,
    ...(o.deploymentBlocker ? { deploymentBlocker: o.deploymentBlocker } : {}),
  }
}

// ---------------------------------------------------------------------------
// Injection hunter — untrusted input reaching a dangerous sink
// ---------------------------------------------------------------------------

const INJECTION_SINKS: SinkPattern[] = [
  {
    kind: "injection",
    test: /(?:cursor|DB|db|conn|connection)\s*\.\s*(?:execute|executemany|query)\s*\(\s*(f?["'][^"']*["']\s*(?:%|\+|\{|\bformat\b|f"))|execute\s*\(\s*f["']/,
    sinkLabel: "SQL statement construction",
    payload: "x' OR '1'='1",
    compose: (sinkLine, taint, payload) => composeInterpolation(sinkLine, taint, payload),
  },
  {
    kind: "shell",
    test: /(?:os\.(?:system|popen)|subprocess\.\w+|execFile|execSync|spawnSync|child\.exec)\s*\(/,
    sinkLabel: "process execution",
    payload: "; touch /tmp/pwned",
    compose: (sinkLine, taint, payload) => composeInterpolation(sinkLine, taint, payload),
  },
  {
    kind: "xss",
    test: /render_template_string\s*\(|dangerouslySetInnerHTML|\.innerHTML\s*=|document\.write\s*\(/,
    sinkLabel: "HTML rendering",
    payload: "<script>alert(1)</script>",
    compose: (sinkLine, taint, payload) => composeInterpolation(sinkLine, taint, payload),
  },
  {
    kind: "deserialization",
    test: /(?:pickle|marshal|cPickle)\.loads?\s*\(/,
    sinkLabel: "native deserialization",
    payload: "__reduce__ payload",
    compose: null,
  },
  {
    kind: "injection",
    test: /\$queryRawUnsafe|\$executeRawUnsafe|db\.query\s*\(\s*`|query\s*\(\s*["'][^"']*\$\{/,
    sinkLabel: "raw SQL interface",
    payload: "1 OR 1=1",
    compose: (sinkLine, taint, payload) => composeInterpolation(sinkLine, taint, payload),
  },
]

/** Bounded local reproduction: emulate the string interpolation of the sink line. */
function composeInterpolation(sinkLine: string, taint: string, payload: string): { composed: string; observed: string } | null {
  const fString = sinkLine.match(/f["']([^"']*)["']/)
  if (fString) {
    const composed = fString[1].replace(/\{([^}]+)\}/g, (full, expr) => {
      const v = expr.trim().split(/[.+\-*/ %]/)[0].trim()
      return v && (taint === v || taint.includes(v)) ? payload : full
    })
    return {
      composed,
      observed: `Locally composing the sink's f-string with attacker input "${payload}" yields: ${composed} — the attacker-controlled value is part of the statement passed to the sink, so the attacker controls the executed/printed construct beyond the intended value.`,
    }
  }
  const concat = sinkLine.match(/["']([^"']*)["']\s*\+\s*([A-Za-z_$][\w$.]*)/)
  if (concat && (taint === concat[2] || concat[2].includes(taint))) {
    return {
      composed: `${concat[1]}${payload}`,
      observed: `Locally composing the concatenated argument with attacker input "${payload}" yields: ${concat[1]}${payload} — the attacker-controlled value is appended into the sink argument.`,
    }
  }
  const pct = sinkLine.match(/["']([^"']*%[^"']*)["']\s*%/)
  if (pct) {
    const composed = pct[1].replace(/%s/g, payload)
    return {
      composed,
      observed: `Locally formatting the %-style sink argument with attacker input "${payload}" yields: ${composed} — the attacker-controlled value is substituted into the statement passed to the sink.`,
    }
  }
  return null
}

function findTaintInBlock(block: FunctionBlock, file?: RepoFile): { vars: string[]; entry: { line: number; desc: string } | null } {
  const vars: string[] = []
  let entry: { line: number; desc: string } | null = null
  block.lines.forEach((l, idx) => {
    const py = PY_SOURCE.exec(l)
    if (py) {
      vars.push(py[1])
      if (!entry) entry = { line: block.startLine + idx, desc: "request-derived value is assigned" }
    }
    const js = JS_SOURCE.exec(l)
    if (js) {
      vars.push(js[1])
      if (!entry) entry = { line: block.startLine + idx, desc: "request-derived value is assigned" }
    }
    const destructure = JS_DESTRUCTURE.exec(l)
    if (destructure) {
      for (const name of destructure[1].split(",").map((s) => s.trim())) {
        if (name) vars.push(name)
      }
      if (!entry) entry = { line: block.startLine + idx, desc: "request-derived values are destructured" }
    }
    if (PY_SOURCE_DIRECT.test(l) && !entry) entry = { line: block.startLine + idx, desc: "request input used directly" }
  })
  // Python route handlers: every function parameter is untrusted route input
  if (file?.path.endsWith(".py")) {
    const decoratorLine = file.lines[block.startLine - 2]
    if (decoratorLine && PY_ROUTE_DECORATOR.test(decoratorLine)) {
      const args = PY_DEF_ARGS.exec(block.lines[0] ?? "")
      if (args) {
        for (const param of args[2].split(",")) {
          const name = param.split(/[=:\s]/)[0].trim()
          if (name && name !== "self") {
            vars.push(name)
            if (!entry) entry = { line: block.startLine, desc: `route parameter "${name}" is request input` }
          }
        }
      }
    }
  }
  return { vars, entry }
}

function huntInjection(ctx: HunterContext): AuditCandidate[] {
  const out: AuditCandidate[] = []
  const blocks = blocksFor(ctx.file)
  for (const block of blocks) {
    const { vars, entry } = findTaintInBlock(block, ctx.file)
    const directReq = block.lines.some((l) => /request\.(args|form|values|json|data|files)|req\.json\(\)|req\.body|searchParams/.test(l))
    if (vars.length === 0 && !directReq) continue
    for (let i = 0; i < block.lines.length; i++) {
      const line = block.lines[i]
      const lineNo = block.startLine + i
      for (const sink of INJECTION_SINKS) {
        if (!sink.test.test(line)) continue
        const usesTaint =
          vars.some((v) => new RegExp(`\\b${escapeRe(v)}\\b`).test(line)) ||
          (/request\.(args|form|values|json|data|files)/.test(line) && sink.kind !== "shell") ||
          (/req\.json\(\)|req\.body|req\.nextUrl|searchParams|params\./.test(line) && sink.kind !== "shell")
        if (!usesTaint) continue
        const composed = sink.compose ? sink.compose(line, vars[0] ?? "request", sink.payload) : null
        const trace: TraceStep[] = [
          {
            kind: "entrypoint",
            file: ctx.file.path,
            line: entry?.line ?? block.startLine,
            scope: block.name,
            description: entry?.desc ?? "request-derived input enters this handler",
          },
          {
            kind: "sink",
            file: ctx.file.path,
            line: lineNo,
            scope: block.name,
            description: `${sink.sinkLabel} receives a value derived from request input without parameterization or encoding`,
          },
        ]
        out.push(
          makeCandidate(ctx, {
            slug: `injection-${sink.kind}`,
            title: `${sink.sinkLabel} composed from request input`,
            description: `Request input reaches ${sink.sinkLabel} through string interpolation/concatenation, so the attacker controls the construct beyond the intended value (${sink.kind} class).`,
            claimedRootCause: `The sink argument is built with unescaped interpolation of request input instead of a parameterized/encoded equivalent.`,
            trace,
            evidence: [
              { file: ctx.file.path, line: entry?.line ?? block.startLine, description: entry?.desc ?? "request input source" },
              { file: ctx.file.path, line: lineNo, description: `sink line: ${line.trim().slice(0, 180)}` },
            ],
            severity: sink.kind === "injection" || sink.kind === "shell" ? "critical" : "high",
            localReproduction: composed
              ? {
                  instructions: [
                    `Read ${ctx.file.path}:${lineNo} and confirm the sink argument is interpolation-derived`,
                    `Locally compose the sink's string template with the payload below (string composition only — no target code executes)`,
                  ],
                  payload: sink.payload,
                  observed: composed.observed,
                }
              : {
                  instructions: [`Read ${ctx.file.path}:${lineNo} and confirm the sink argument is interpolation-derived`],
                  payload: sink.payload,
                  observed: `Static source trace: the sink argument at ${ctx.file.path}:${lineNo} interpolates a request-derived value; no parameterization boundary exists between entry and sink.`,
                },
            remediationStrategy:
              sink.kind === "injection"
                ? "Use parameterized statements (placeholders) so the value never alters query semantics; enforce at the last trusted decision point before the query call."
                : sink.kind === "xss"
                  ? "Escape the value for the output context or render it as text, never as markup."
                  : sink.kind === "shell"
                    ? "Pass an argument array to the process API with shell semantics disabled."
                    : "Replace native deserialization with a safe data format (JSON).",
            reproMethod: composed ? "local" : "source",
          }),
        )
        break
      }
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Access control hunter — surfaces gated by authentication but not authorization
// ---------------------------------------------------------------------------

function huntAccessControl(ctx: HunterContext): AuditCandidate[] {
  const out: AuditCandidate[] = []
  const f = ctx.file
  if (f.path.endsWith(".py")) {
    const usesAuth = /login_required|requires_auth|@auth/i.test(f.content)
    if (!usesAuth) {
      hunterResult(ctx.unit, ctx.hunterId, "no auth decorators in this file; authorization model reviewed at source level")
      return out
    }
    f.lines.forEach((l, i) => {
      if (!/@app\.route\(|@blueprint\.route\(/.test(l)) return
      let j = i + 1
      let hasAuth = false
      while (j < f.lines.length && !/^\s*def\s+/.test(f.lines[j])) {
        if (/login_required|requires_auth|@auth/i.test(f.lines[j])) hasAuth = true
        j++
      }
      if (j < f.lines.length && !hasAuth) {
        out.push(
          makeCandidate(ctx, {
            slug: "authz-missing",
            title: "Route reachable without the authorization gate its siblings enforce",
            description: "This file applies an auth decorator to sibling routes, but this route is reachable without it — the handler runs for any requester.",
            claimedRootCause: "Missing authorization decorator on one route of a file whose other routes are gated.",
            trace: [
              { kind: "entrypoint", file: f.path, line: i + 1, scope: "route", description: "route registered without an auth decorator" },
              { kind: "sink", file: f.path, line: j + 1, scope: "handler", description: "handler body executes without authorization" },
            ],
            evidence: [
              { file: f.path, line: i + 1, description: `route declaration: ${l.trim().slice(0, 160)}` },
              { file: f.path, line: j + 1, description: "ungated handler" },
            ],
            severity: "high",
            localReproduction: {
              instructions: [
                `Read ${f.path} and list its route decorators`,
                `Confirm sibling routes carry an auth decorator while this route does not`,
              ],
              payload: "unauthenticated request to this route",
              observed: `Static authorization map of ${f.path}: sibling routes gate on the auth decorator; this route's decorator chain contains none, so the handler executes for an unauthenticated principal.`,
            },
            remediationStrategy: "Apply the same authorization decorator used by sibling routes at this route registration.",
            reproMethod: "source",
          }),
        )
      }
    })
    return out
  }

  // TS: exported route handlers in a file where a sibling is auth-gated
  const methods = [...f.content.matchAll(/export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)\b/g)]
  const hasAuthz = /getServerSession|auth\(\)|requireSession|session|verifyToken|x-bridge-token/i.test(f.content)
  if (methods.length > 0 && hasAuthz) {
    const gated = methods.filter((m) => {
      const from = (m.index ?? 0)
      const chunk = f.content.slice(from, from + 400)
      return /getServerSession|auth\(\)|requireSession|session|verifyToken/i.test(chunk)
    })
    for (const m of methods) {
      if (gated.includes(m)) continue
      const lineNo = lineOfIndex(f.lines, m.index ?? 0)
      out.push(
        makeCandidate(ctx, {
          slug: "authz-missing",
          title: `Exported ${m[1]} handler without the authorization check this file applies elsewhere`,
          description: `The file contains authorization markers, but the exported ${m[1]} handler body has none between the entrypoint and its data operations.`,
          claimedRootCause: "Missing authorization check in one exported handler of a file whose other handlers authorize.",
          trace: [
            { kind: "entrypoint", file: f.path, line: lineNo, scope: m[1], description: `exported ${m[1]} handler accepts the raw request` },
            { kind: "sink", file: f.path, line: lineNo, scope: m[1], description: "handler performs data operations without an authorization decision" },
          ],
          evidence: [{ file: f.path, line: lineNo, description: `exported handler without authorization: ${f.lines[lineNo - 1]?.trim().slice(0, 160)}` }],
          severity: "high",
          localReproduction: {
            instructions: [`Read ${f.path}:${lineNo} and the sibling handlers in the same file`],
            payload: "request to this route without credentials",
            observed: `Static authorization map: sibling handlers in ${f.path} contain an authorization marker; the ${m[1]} handler body between entry and its first data operation contains none.`,
          },
          remediationStrategy: "Apply the same authorization decision used by sibling handlers before the first data operation.",
          reproMethod: "source",
        }),
      )
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Resource & file handling hunter — path traversal
// ---------------------------------------------------------------------------

function huntResourceFile(ctx: HunterContext): AuditCandidate[] {
  const out: AuditCandidate[] = []
  const blocks = blocksFor(ctx.file)
  const traversalPayload = "../../etc/passwd"
  for (const block of blocks) {
    const { vars } = findTaintInBlock(block)
    for (let i = 0; i < block.lines.length; i++) {
      const line = block.lines[i]
      const lineNo = block.startLine + i
      const directReq = /open\s*\(\s*request\.|send_file\s*\(\s*request\.|readFile|writeFile|send_file\s*\(/.test(line)
      const viaVar = vars.some((v) => new RegExp(`(?:open|send_file|readFile|writeFile|createReadStream)\\s*\\(\\s*(?:.*\\+\\s*)?${escapeRe(v)}\\b`).test(line))
      const pathJoin = /(?:path\.join|join)\s*\([^)]*(?:request\.|\${vars.length ? vars.map(escapeRe).join("|") : "___"})/.test(line)
      if (!directReq && !viaVar && !pathJoin) continue
      // locally demonstrate the traversal with the platform's real path resolution
      let base = "/var/app/uploads"
      const baseMatch = line.match(/["']([^"']+)["']/)
      if (baseMatch && baseMatch[1].startsWith("/")) base = baseMatch[1]
      const resolved = path.posix.normalize(path.posix.join(base, traversalPayload))
      const observed = `Locally resolving path.posix.join("${base}", "${traversalPayload}") yields "${resolved}" — the request-derived path escapes the intended directory, so arbitrary files outside the base are addressed.`
      out.push(
        makeCandidate(ctx, {
          slug: "path-traversal",
          title: "Request-derived path reaches a file operation without allow-list confinement",
          description: "A path originating from request input reaches open()/send_file()/readFile() without normalization or allow-listing, enabling traversal outside the intended directory.",
          claimedRootCause: "File operation argument accepts arbitrary request-derived paths with no base-directory confinement.",
          trace: [
            { kind: "entrypoint", file: ctx.file.path, line: block.startLine, scope: block.name, description: "request-derived path value assigned" },
            { kind: "sink", file: ctx.file.path, line: lineNo, scope: block.name, description: "file operation receives the raw request-derived path" },
          ],
          evidence: [
            { file: ctx.file.path, line: lineNo, description: `sink line: ${line.trim().slice(0, 160)}` },
          ],
          severity: "high",
          localReproduction: {
            instructions: [
              `Read ${ctx.file.path}:${lineNo}`,
              `Resolve the composed path locally with Node's path.posix.join("<base>", "../../etc/passwd")`,
            ],
            payload: traversalPayload,
            observed,
          },
          remediationStrategy: "Constrain the value to an allow-list or verify that the resolved path stays inside the intended base directory at the last trusted decision point.",
          reproMethod: "local",
        }),
      )
      break
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Cryptography & secrets hunter
// ---------------------------------------------------------------------------

function huntCryptoSecrets(ctx: HunterContext): AuditCandidate[] {
  const out: AuditCandidate[] = []
  const f = ctx.file
  f.lines.forEach((l, i) => {
    const lineNo = i + 1
    // weak randomness used for security values (python random / JS Math.random near token/key naming)
    if ((/\brandom\b.*|\bMath\.random\b/.test(l) && /(token|secret|key|session|password|nonce|otp)/i.test(l)) || /generate_session_token|random\.choice/.test(l)) {
      if (/random\.choice|random\.random|Math\.random/.test(l) || (f.path.endsWith(".py") && /random\b/.test(l))) {
        out.push(
          makeCandidate(ctx, {
            slug: "weak-randomness",
            title: "Security value generated with a non-cryptographic RNG",
            description: "A token/session/secret-adjacent value is generated from a general-purpose RNG, so outputs are predictable and guessable.",
            claimedRootCause: "Non-cryptographic randomness source used for a security-critical value.",
            trace: [
              { kind: "entrypoint", file: f.path, line: lineNo, scope: "module", description: "value generator defined" },
              { kind: "sink", file: f.path, line: lineNo, scope: "module", description: "predictable value returned" },
            ],
            evidence: [{ file: f.path, line: lineNo, description: `RNG line: ${l.trim().slice(0, 160)}` }],
            severity: "medium",
            localReproduction: {
              instructions: [`Read ${f.path}:${lineNo} and note the RNG used for the security value`],
              payload: "predictable sequence",
              observed: `Source review: the security-critical value at ${f.path}:${lineNo} derives from a non-cryptographic RNG whose sequence is predictable without a secret.`,
            },
            remediationStrategy: "Generate the value with a CSPRNG (secrets module / crypto.randomBytes) of equal or greater length.",
            reproMethod: "source",
          }),
        )
      }
    }
    // weak password hashing
    if (/hashlib\.(md5|sha1)\s*\(/.test(l)) {
      out.push(
        makeCandidate(ctx, {
          slug: "weak-hash",
          title: "Password hashing with a broken digest",
          description: "Passwords are hashed with MD5/SHA-1, which is unsuitable for password storage (fast, collision-broken).",
          claimedRootCause: "Legacy fast digest used for password storage.",
          trace: [
            { kind: "entrypoint", file: f.path, line: lineNo, scope: "module", description: "password hashing function defined" },
            { kind: "sink", file: f.path, line: lineNo, scope: "module", description: "weak digest returned" },
          ],
          evidence: [{ file: f.path, line: lineNo, description: `digest line: ${l.trim().slice(0, 160)}` }],
          severity: "high",
          localReproduction: {
            instructions: [`Read ${f.path}:${lineNo}`],
            payload: "offline brute force",
            observed: `Source review: password values are hashed with a fast broken digest at ${f.path}:${lineNo}; an offline attacker can test candidates at billions per second.`,
          },
          remediationStrategy: "Migrate to a memory-hard KDF (argon2id/bcrypt/scrypt) with per-user salt and a work factor.",
          reproMethod: "source",
        }),
      )
    }
    // hardcoded live secret literals
    const secretHit =
      /\b(?:AWS_SECRET_ACCESS_KEY|AWS_ACCESS_KEY_ID|STRIPE_API_KEY|JWT_SECRET|SLACK_WEBHOOK_URL|DATABASE_URL|API_KEY|SECRET_KEY|SECRET|ACCESS_TOKEN)\b\s*[:=]\s*["']([^"']{12,})["']/.exec(
        l,
      )
    if (secretHit && !/\[REDACTED|placeholder|xxx|<[^>]+>/.test(secretHit[1])) {
      out.push(
        makeCandidate(ctx, {
          slug: "hardcoded-secret",
          title: `Hardcoded secret literal (${secretHit[0].split(/[:=]/)[0].trim()})`,
          description: "A secret credential is embedded in source, so every party with repository read access holds the credential, and rotation requires a code change.",
          claimedRootCause: "Secret materialized as a source literal instead of environment injection.",
          trace: [
            { kind: "entrypoint", file: f.path, line: lineNo, scope: "module", description: "secret literal defined in configuration" },
            { kind: "sink", file: f.path, line: lineNo, scope: "module", description: "credential usable by any repository reader" },
          ],
          evidence: [{ file: f.path, line: lineNo, description: `secret assignment of length ${secretHit[1].length} (value redacted from this record)` }],
          severity: "high",
          localReproduction: {
            instructions: [`Read ${f.path}:${lineNo} and confirm the literal is a credential-shaped value`],
            payload: "repository read access",
            observed: `Source review: a credential-shaped literal (length ${secretHit[1].length}, value withheld) is committed at ${f.path}:${lineNo}. Any principal with repository read access obtains the credential.`,
          },
          remediationStrategy: "Move the credential to environment injection, rotate the exposed value, and add a pre-commit secret scanner.",
          reproMethod: "source",
        }),
      )
    }
  })
  return out
}

// ---------------------------------------------------------------------------
// Obvious things hunter (the literal checklist)
// ---------------------------------------------------------------------------

function huntObvious(ctx: HunterContext): AuditCandidate[] {
  const out: AuditCandidate[] = []
  const f = ctx.file
  f.lines.forEach((l, i) => {
    const lineNo = i + 1
    // debug mode on in code
    if (/debug\s*=\s*True/.test(l)) {
      out.push(
        makeCandidate(ctx, {
          slug: "debug-enabled",
          title: "Debug mode enabled in application configuration",
          description: "Flask debug mode is on: on error the interactive debugger is served to the requester, which is remote code execution in debug deployments.",
          claimedRootCause: "Debug flag enabled in code rather than environment-gated configuration.",
          trace: [
            { kind: "entrypoint", file: f.path, line: lineNo, scope: "module", description: "application run with debug enabled" },
            { kind: "sink", file: f.path, line: lineNo, scope: "module", description: "error pages render the interactive debugger" },
          ],
          evidence: [{ file: f.path, line: lineNo, description: l.trim().slice(0, 160) }],
          severity: "high",
          localReproduction: {
            instructions: [`Read ${f.path}:${lineNo}`],
            payload: "request that raises an exception",
            observed: `Source review: app.run(debug=True) at ${f.path}:${lineNo} enables the Werkzeug interactive debugger on error responses for any requester.`,
          },
          remediationStrategy: "Run with debug disabled in every deployed mode; gate any local debug switch behind an environment variable that defaults to off.",
          reproMethod: "source",
        }),
      )
    }
    // CORS wildcard + credentials / ALLOWED_HOSTS wildcard
    if (/Access-Control-Allow-Origin["']?\s*[,:]\s*["']\*["']/.test(l) || /ALLOWED_HOSTS\s*=\s*\[\s*["']\*["']\s*\]/.test(l)) {
      out.push(
        makeCandidate(ctx, {
          slug: "wildcard-trust",
          title: "Wildcard host/origin trust in configuration",
          description: "Host/origin verification is disabled by a wildcard, letting any origin or Host header be accepted by the application.",
          claimedRootCause: "Wildcard allow-list disables the origin/host control.",
          trace: [
            { kind: "entrypoint", file: f.path, line: lineNo, scope: "module", description: "wildcard trust configured" },
            { kind: "sink", file: f.path, line: lineNo, scope: "module", description: "all origins/hosts accepted" },
          ],
          evidence: [{ file: f.path, line: lineNo, description: l.trim().slice(0, 160) }],
          severity: "medium",
          localReproduction: {
            instructions: [`Read ${f.path}:${lineNo}`],
            payload: "arbitrary origin",
            observed: `Source review: the wildcard at ${f.path}:${lineNo} disables origin/host discrimination for the application.`,
          },
          remediationStrategy: "Enumerate the trusted origins/hosts explicitly.",
          reproMethod: "source",
        }),
      )
    }
  })
  return out
}

// ---------------------------------------------------------------------------
// Business logic / feature abuse / chained hunters (light deterministic rules)
// ---------------------------------------------------------------------------

function huntBusinessLogic(ctx: HunterContext): AuditCandidate[] {
  const out: AuditCandidate[] = []
  const f = ctx.file
  if (!f.path.endsWith(".py")) return out
  // check-then-act on existence without transaction: findUnique/find followed by create
  const lines = f.lines
  for (let i = 0; i < lines.length; i++) {
    if (/\.findUnique\(|\.findFirst\(|\.findOne\(|SELECT .* FROM .*\bWHERE\b/i.test(lines[i])) {
      const window = lines.slice(i + 1, i + 12)
      const hasCreate = window.some((w) => /\.create\(|\.createMany\(|INSERT INTO/i.test(w))
      const hasTx = window.some((w) => /\$transaction|BEGIN|withForUpdate|FOR UPDATE/i.test(w))
      if (hasCreate && !hasTx) {
        out.push(
          makeCandidate(ctx, {
            slug: "check-then-act",
            title: "Existence check and insert are not atomic",
            description: "A read-then-write sequence without a transaction/lock: concurrent requests can both pass the existence check and create duplicates or violate the uniqueness invariant.",
            claimedRootCause: "Non-atomic check-then-act on shared state.",
            trace: [
              { kind: "entrypoint", file: f.path, line: i + 1, scope: "handler", description: "existence check executed" },
              { kind: "sink", file: f.path, line: i + 1 + window.findIndex((w) => /\.create\(|INSERT INTO/i.test(w)) + 1, scope: "handler", description: "insert executed without transaction" },
            ],
            evidence: [{ file: f.path, line: i + 1, description: `check: ${lines[i].trim().slice(0, 150)}` }],
            severity: "medium",
            localReproduction: {
              instructions: [`Read ${f.path}:${i + 1} through the following insert`, "Interleave two concurrent requests through the same sequence"],
              payload: "two concurrent identical requests",
              observed: `Source review: the check at ${f.path}:${i + 1} and the following write are separate statements with no transaction or unique constraint visible, so interleaved requests can both pass the check.`,
            },
            remediationStrategy: "Enforce the invariant with a unique constraint or wrap check+insert in one transaction.",
            reproMethod: "source",
          }),
        )
        break
      }
    }
  }
  return out
}

function huntFeatureAbuse(ctx: HunterContext): AuditCandidate[] {
  // unbounded listing without pagination -> enumeration of all records
  const out: AuditCandidate[] = []
  const f = ctx.file
  f.lines.forEach((l, i) => {
    if (/\.findMany\(\s*\{\s*(?:orderBy[^}]*)?\s*\}\s*\)/.test(l) && !/take|limit|TOP\b/i.test(l)) {
      out.push(
        makeCandidate(ctx, {
          slug: "unbounded-list",
          title: "Unbounded listing query",
          description: "A listing query without a take/limit reads every row; a large or attacker-grown dataset turns the endpoint into an unbounded resource consumer and full-dataset disclosure.",
          claimedRootCause: "Missing result bound on a listing operation.",
          trace: [
            { kind: "entrypoint", file: f.path, line: i + 1, scope: "handler", description: "listing handler executes" },
            { kind: "sink", file: f.path, line: i + 1, scope: "handler", description: "unbounded query materializes all rows" },
          ],
          evidence: [{ file: f.path, line: i + 1, description: l.trim().slice(0, 160) }],
          severity: "low",
          localReproduction: {
            instructions: [`Read ${f.path}:${i + 1}`],
            payload: "large dataset",
            observed: `Source review: the listing at ${f.path}:${i + 1} has no take/limit; result cardinality is unbounded.`,
          },
          remediationStrategy: "Add an explicit maximum page size at the query.",
          reproMethod: "source",
        }),
      )
    }
  })
  return out
}

function huntChained(ctx: HunterContext): AuditCandidate[] {
  // second-order: tainted data stored then rendered without escaping in another file
  const out: AuditCandidate[] = []
  const f = ctx.file
  if (/dangerouslySetInnerHTML|\.innerHTML\s*=/.test(f.content)) {
    const hit = f.lines.findIndex((l) => /dangerouslySetInnerHTML|\.innerHTML\s*=/.test(l))
    if (hit >= 0) {
      const lineNo = hit + 1
      const sinksUntaint = f.content.includes("escapeHtml") || f.content.includes("sanitize") || f.content.includes("DOMPurify")
      if (sinksUntaint) {
        hunterResult(ctx.unit, ctx.hunterId, "raw HTML sink present but escaped/sanitized at source level (escapeHtml/sanitizer visible)")
        return out
      }
      out.push(
        makeCandidate(ctx, {
          slug: "second-order-xss",
          title: "Raw HTML sink renders values without escaping",
          description: "A raw HTML sink renders values with no escaping/sanitizer visible in the module; values stored by other code paths become script in this rendering context.",
          claimedRootCause: "Unescaped value rendered into raw HTML context.",
          trace: [
            { kind: "entrypoint", file: f.path, line: lineNo, scope: "render", description: "raw HTML sink receives a value" },
            { kind: "sink", file: f.path, line: lineNo, scope: "render", description: "value rendered as markup without escaping" },
          ],
          evidence: [{ file: f.path, line: lineNo, description: f.lines[lineNo - 1].trim().slice(0, 160) }],
          severity: "high",
          localReproduction: {
            instructions: [`Read ${f.path}:${lineNo}`, "Check the module for an escaping/sanitizing boundary on the rendered value"],
            payload: "<script>alert(1)</script>",
            observed: `Source review: the raw HTML sink at ${f.path}:${lineNo} renders a value with no escape/sanitize boundary in the module.`,
          },
          remediationStrategy: "Escape the value for the HTML context or sanitize it with an allow-list before rendering.",
          reproMethod: "source",
        }),
      )
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Wave orchestration
// ---------------------------------------------------------------------------

type Hunter = (ctx: HunterContext) => AuditCandidate[]

const HUNTERS: { className: string; hunter: Hunter }[] = [
  { className: "Injection", hunter: huntInjection },
  { className: "Access control", hunter: huntAccessControl },
  { className: "Resource and file handling", hunter: huntResourceFile },
  { className: "Cryptography and secrets", hunter: huntCryptoSecrets },
  { className: "Business logic", hunter: huntBusinessLogic },
  { className: "Feature abuse and data leakage", hunter: huntFeatureAbuse },
  { className: "Chained vulnerabilities and trust boundaries", hunter: huntChained },
  { className: "Obvious things", hunter: huntObvious },
]

export interface WaveResult {
  candidates: AuditCandidate[]
  /** local reproductions to promote as artifacts: fingerprint -> artifact text */
  reproductions: Map<string, { hunterId: string; text: string }>
}

export function huntWave(files: RepoFile[], ledger: CoverageUnit[]): WaveResult {
  const fileMap = new Map(files.map((f) => [f.path, f]))
  const candidates: AuditCandidate[] = []
  const reproductions = new Map<string, { hunterId: string; text: string }>()
  const seenFingerprints = new Set<string>()
  let n = 0

  for (const unit of ledger) {
    const assignment = HUNTERS.find((h) => h.className === unit.attack_class)
    if (!assignment) {
      // not assigned in this pass (Wildcard class is folded into the others)
      unit.status = "not_applicable"
      unit.agent_id = null
      unit.reviewed_paths = []
      unit.local_checks = []
      unit.result_fingerprints = []
      unit.unresolved = ["attack class not assigned to any hunter in this automated wave"]
      continue
    }
    const file = fileMap.get(unit.starting_paths[0])
    if (!file) {
      unit.status = "out_of_scope"
      unit.agent_id = null
      unit.reviewed_paths = []
      unit.local_checks = []
      unit.result_fingerprints = []
      unit.unresolved = ["surface file not present in the loaded file set"]
      continue
    }
    n += 1
    const hunterId = `hunter1-${String(n).padStart(3, "0")}`
    const found = assignment.hunter({ file, unit, hunterId })
    if (found.length === 0 && unit.status !== "covered") {
      hunterResult(unit, hunterId, `hunter ${hunterId} completed ${unit.attack_class} review of ${file.path}: no boundary violation surfaced by the deterministic rule engine`)
    }
    for (const c of found) {
      // fingerprint-stable dedup: independent hunters on sibling surface units of
      // the same file surface the same root cause — one candidate per fingerprint
      // (every unit's ledger state still records its own evidence)
      if (!seenFingerprints.has(c.fingerprint)) {
        seenFingerprints.add(c.fingerprint)
        candidates.push(c)
      }
      if (c.localReproduction.observed.startsWith("Locally ")) {
        reproductions.set(c.fingerprint, {
          hunterId,
          text: [
            `# bounded local reproduction — ${c.fingerprint}`,
            `attack class: ${c.attackClass}`,
            `payload: ${c.localReproduction.payload}`,
            ``,
            ...c.localReproduction.instructions.map((s) => `- ${s}`),
            ``,
            `observed: ${c.localReproduction.observed}`,
          ].join("\n"),
        })
      }
    }
  }

  return { candidates, reproductions }
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function lineOfIndex(lines: string[], charIndex: number): number {
  let acc = 0
  for (let i = 0; i < lines.length; i++) {
    acc += lines[i].length + 1
    if (charIndex < acc) return i + 1
  }
  return 1
}
