 <div align="center">

<img src="assets/logo.png" alt="AEGIS v2 logo" width="420" />

# `>_ AEGIS`

**Autonomous Engine for Guarding, Inspecting & Securing**

`[ REPO // AEGIS_V2.0 ]` `[ OFFENSIVE_SEC // CYBER_DEFENSE // GITHUB_RELEASE ]`

![release](https://img.shields.io/badge/RELEASE-v2.0-00ff41?style=for-the-badge&labelColor=0d1117)
![branch](https://img.shields.io/badge/BRANCH-main__v2-00ff41?style=for-the-badge&labelColor=0d1117)
![merge](https://img.shields.io/badge/AUTO--MERGE-NEVER-ff2e2e?style=for-the-badge&labelColor=0d1117)
![sandbox](https://img.shields.io/badge/SANDBOX-NO__NETWORK-00ff41?style=for-the-badge&labelColor=0d1117)

</div>

---

```text
root@aegis:~# aegis scan https://github.com/<target>/<repo> --mode auto-fix --wait

[+] RESOLVE ....... pinned to exact commit
[+] CLONE ......... shallow, read-only
[+] SCAN .......... gitleaks | bandit | semgrep | pip-audit | security-audit-skill
[+] TRIAGE ........ severity + false-positive suppression (reasoning logged)
[+] REMEDIATE ..... max 3 attempts / finding, budget-capped
[+] VERIFY ........ ephemeral sandbox, 4 gates, zero credentials
[+] REPORT ........ MD / HTML / PDF + PR payload

[!] NEVER merges. NEVER touches protected branches. PR-only.
```

## `// WHAT_IS_THIS`

AEGIS is a **self-hosted security-audit pipeline**. Feed it a Git repo URL and it runs:

```text
SCAN  ->  TRIAGE  ->  REMEDIATE  ->  VERIFY  ->  REPORT
```

**The rules of engagement:**

- **Deterministic scanners set ground truth.** The LLM router interprets findings and drafts patches. It **never** adjudicates detection.
- **Every mutation passes an isolated verification gate.**
- **Fixes ship as a pull request.** AEGIS never merges and never writes to protected branches.

Two modes, picked at run time:

| Mode | What it does |
|------|--------------|
| `report-only` | Scan, triage, report. No patches. |
| `auto-fix` | Draft patches, verify in sandbox, stage a PR payload. |

---

## `// BOOT_SEQUENCE`

**Requirements:** Node 20+ / Bun 1.1+, Python 3.12 (sandbox test gate), SQLite (bundled).

```bash
bun install                 # install dependencies
cp .env.example .env        # configure (see below)
bun run db:push             # create the SQLite schema at db/custom.db
bun run dev                 # start the console on http://localhost:3000
#                           # open it through the gateway at :81 for live
#                           # events; :3000 alone serves the UI only
```

The realtime event stream (`mini-services/aegis-realtime`, Socket.io on `:3001`) and the Caddy gateway (`:81 -> :3000`) are started by the hosting environment. In a plain deployment, run `bun run dev` inside `mini-services/aegis-realtime` as well and front both with any reverse proxy.

---

## `// ENV_CONFIG`

| Variable | Purpose | Default |
|----------|---------|---------|
| `DATABASE_URL` | SQLite file URL for the event store + findings store | `file:.../db/custom.db` |
| `GROQ_API_KEY` | Optional OpenAI-compatible key (Groq). Empty = self-hosted deterministic engine | unset |
| `GROQ_MODEL` | Model id (whitelist in `src/lib/aegis/groq.ts`) | `llama-3.3-70b-versatile` |
| `AEGIS_BRIDGE_TOKEN` | Shared secret for the realtime `/broadcast` bridge (**fail-closed** when unset) | unset |
| `AEGIS_NOTIFIER` | Pluggable notifier for Critical alerts (`console` = console + run-log event) | `console` |

Runtime overrides (key, model, budgets, protected paths) can also be set from the console's **Settings** dialog. They live in the `Setting` table and take precedence over the environment.

---

## `// LAUNCH_AUDIT`

### Web console (recommended)

Open `/`, paste a repo URL into the launcher. The audit starts automatically (paste-to-audit, toggleable), streams live through the seven stages, and produces the report center (Markdown / HTML / PDF export / PR payload).

### CLI

```bash
scripts/aegis scan <repoUrl> [--mode auto-fix|report-only] [--wait]
scripts/aegis help      # runs, status, report, escalations, stats
```

### CI

`.github/workflows/aegis.yml` supports scheduled or manual dispatch, a multi-repo matrix, bounded polling and report artifacts.

Set `AEGIS_ENDPOINT` + `AEGIS_TOKEN` (**read + PR-creation scope only**) as repository secrets.

### Targets

Any public (or credential-accessible) GitHub URL, shallow-cloned and pinned to an exact commit, or the bundled fixtures:

| Target | Contents |
|--------|----------|
| `sample://vuln-blog` | Flask app with ~30 planted issues: hardcoded AWS/Stripe/DB secrets, SQLi (f-string + concatenation), command injection (`os.system`, `subprocess` with `shell=True`), weak MD5, insecure `pickle`/`yaml.load`, TLS verification disabled, CVE-pinned deps (`flask 0.12.2`, `pyyaml 3.12`, ...), an unhandled exception, unclosed files, and an offline pytest suite (`tests/test_smoke.py`) |
| `sample://clean-service` | Mostly-clean payments service: three residual hygiene findings and one documented false positive |

---

## `// KILL_CHAIN` (the pipeline)

```text
RESOLVE -> CLONE (pinned SHA) -> SCAN -> TRIAGE -> REMEDIATE -> VERIFY -> REPORT
```

### `[1] SCAN`
Pluggable driver harness: **gitleaks, bandit, semgrep, pip-audit/OSV semantics**, vendored TypeScript drivers behind one normalized finding schema. Plus the vendored Cloudflare `security-audit-skill` six-phase source audit. Cross-tool dedup with corroboration. Coverage and blind spots are reported per scan.

### `[2] TRIAGE`
Model-agnostic LLM router: **Groq -> platform bridge -> deterministic heuristic fallback**. Severity classification and false-positive suppression. Every decision records reasoning + confidence. The LLM never decides detection ground truth. Any upgrade to **Critical** fires the pluggable notifier immediately.

### `[3] REMEDIATE`
Patch drafting, **3 attempts max**, failure context fed forward. Budget and wall-clock caps are checked before every attempt. A breach escalates with full attempt history and the run continues.

### `[4] VERIFY`
Ephemeral, credential-free sandbox. Four gates:

1. Apply patch (exact-match, unambiguous)
2. Run the repo's own pytest suite (`py_compile` fallback when deps can't be collected offline)
3. Targeted re-scan of touched files (per-rule occurrence must **decrease**)
4. Protected-path policy gate (auth-critical code is **never** auto-patched)

### `[5] REPORT`
Markdown / HTML / PDF (print) reports with per-finding evidence, location, severity + SLA table, verified-patch diffs, per-rule FP tracking (>30% flagged), blind spots and KPIs (auto-fix rate, suppression rate, time-to-report, cost). Auto-fix runs stage **one PR payload** with per-finding rationale. Critical fixes are escalated for **mandatory human review** before merge.

### Cross-cutting services

- **Event-sourced run log:** append-only `Event` store. Every scan, prompt, response, patch and test result is recorded and replayable.
- **Findings store:** `DETECTED -> TRIAGED -> (SUPPRESSED | VERIFIED | ESCALATED | REPORTED)`
- **Policy & budget guard:** `src/lib/aegis/policy.ts` (3-attempt limit, cost ceiling, wall-clock ceiling, protected-path gates)
- **Secret redaction:** `src/lib/aegis/redact.ts`. Secrets are masked before any external model call and re-bound only inside the sandbox.

---

## `// FILESYSTEM_MAP`

```text
src/lib/aegis/        engine, drivers, triage, remediation, sandbox, policy, redaction, notifier, reporter
src/lib/aegis/audit/  vendored Cloudflare security-audit-skill (six-phase runner)
src/app/api/          runs, report, stats, escalations, settings routes
src/components/aegis  console UI (launcher, live pipeline, findings, reports, dashboards)
prisma/schema.prisma  Run / Finding / RemediationAttempt / Escalation / Event / LlmCall / Setting
samples/              vulnerable fixture repo + clean fixture repo
mini-services/        aegis-realtime (Socket.io :3001)
scripts/aegis         operator CLI (curl against the API)
skills/               vendored Cloudflare security-audit-skill (gitignored source of truth)
tests + .github/      CI workflow (GitHub Actions)
Dockerfile            sandbox image for patch verification
```

---

## `// SANDBOX_PROTOCOL`

The sandbox image pins Python 3.12 + pytest + the scanner tooling on a **non-root** user. Run it with the full isolation set:

```bash
docker build -t aegis-sandbox:1.0.0 .
docker run --rm --network none --read-only --tmpfs /sandbox:rw,size=64m,exec \
  --pids-limit 64 --cpus 1 --memory 512m --security-opt no-new-privileges \
  -v "$(pwd)/repo-snapshot:/sandbox/repo" aegis-sandbox:1.0.0
```

No Docker daemon? The engine verifies patches in a local throwaway, credential-free directory (`/tmp/aegis-sandbox/attempt-*`) with the **same four gates** and the same pytest entry point. This is the mode active in the current deployment sandbox.

---

## `// VERIFY_THE_VERIFIER`

```bash
bun run lint                       # ESLint (Next.js + TypeScript rules)
bun run test                       # vendored-skill validators + skill self-audit
bunx tsc --noEmit                  # type check
bun run verify                     # formal property checks over the security core

scripts/aegis scan sample://vuln-blog --mode report-only --wait
scripts/aegis scan sample://vuln-blog --mode auto-fix --wait
scripts/aegis report <runId> --format md
```

---

## `// FORMAL_PROOFS` (the fail-closed core)

The security-critical core is checked by an **explicit-state model checker** that runs the project's own functions as the transitions, not a reimplementation.

```bash
bun run verify
```

The ledger is `verify/ledger.tsv`. Every row names the code it covers, the command that re-runs it, its level, and the seeded-defect run (`verify/red/`) that proved the check can fail. *A property that has never failed proves nothing*, so each one was first shown **red** on a planted defect.

| Row | What holds | Level |
|-----|-----------|-------|
| `policy-attempts-bound` | Budget guard: spent never goes negative, attempts never pass the per-finding cap, the gate refuses exactly what `budgetCheck` refuses, every run terminates | exhaustive |
| `dedup-no-loss` | Cross-tool dedup: no finding lost or duplicated, primary is max severity, deterministic order | exhaustive |
| `triage-fallback-floor` | Heuristic fallback (all providers down): one decision per finding, suppression only for the documented weak-hash non-security pattern, placeholder-only downgrades | exhaustive |
| `redact-fail-closed` | Redaction at the egress boundary: every scanner-flagged literal (GL-007 keywords incl. `passwd`/`pwd`, AWS keys, Slack webhooks, PEM blocks) is collected and masked; benign URLs survive | exhaustive |
| `gate-fail-closed` | Decision gate end to end: no suppressed, protected-path or budget-refused finding is ever auto-remediated; every finding lands in exactly one terminal bucket | exhaustive |
| `engine-gate-wiring` | Engine routes through the verified gate (entry + per-attempt calls, per-finding attempt counts, all four terminal escalations) | sampled |

**What the proofs do NOT cover** (kept honest): each model bounds its input grid and says so in its assumptions; the wall clock is frozen (`budgetCheck` reads `Date.now()`, checkers pin `startedAtMs`); LLM drafting and sandbox verification are abstracted into one PASS/FAIL outcome in the gate model (at runtime they are held to the four sandbox gates instead); orchestration, transport and presentation code is waived in the ledger with recorded reasons.

Methodology: the [100x engineer skill](https://github.com/DeadInternetStudios/100x-engineer-skill) (MIT), copied into `.claude/skills/` with its license and notice.

---

## `// KNOWN_LIMITATIONS`

- **Language:** the runtime engine is TypeScript (Next.js 16), not the PRD's Python 3.12 CLI; the deployment environment mandates it. Scanner drivers reimplement gitleaks/bandit/semgrep/pip-audit rule semantics in-engine (Python-first) and are pluggable. The vendored Cloudflare `security-audit-skill` audits every run as a fifth driver. The Dockerfile ships the native scanner stack for sandbox deployments.
- **Docker unavailable** inside this deployment sandbox, so patch verification uses the local ephemeral fallback. All four gates are identical.
- **Network-restricted deployments:** `github.com` and `api.groq.com` may be unreachable (the current sandbox blocks both). The engine degrades honestly: LLM routing falls back to the platform bridge or the deterministic heuristic engine (recorded as `LLM_DEGRADED` events), and repo resolution reports clear guidance after bounded retries. On a network-normal deployment, GitHub cloning and Groq triage activate with no code changes.
- **PR creation:** the payload is fully composed (title, body, verified-fix diffs, mandatory-review statements). Pushing a branch needs a GitHub token with read + PR-creation scope configured at deployment time. AEGIS never merges.
- **Out of scope for v1:** dynamic analysis, IaC scanning, auto-merge, hosts other than GitHub.

---

## `// SAFETY_GUARANTEES`

```text
[x] Never merges. Never writes to protected branches. PR-only delivery.
[x] Repo token scoped to read + PR creation only.
[x] Untrusted repo code runs ONLY in the isolated sandbox
    (no network egress, no credentials, ephemeral FS, bounded runtime).
[x] Secrets redacted before any external model call (fail-closed masking).
[x] Budgets checked before every attempt. Runs always terminate.
    A partial report is always delivered.
```

---

<div align="center">

`COMMIT // 0xAE615` &nbsp;|&nbsp; `BRANCH // MAIN_V2`

**>_ stay paranoid. patch fast. never auto-merge.**

</div>
