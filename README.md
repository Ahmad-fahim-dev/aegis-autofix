<div align="center">

<img src="https://z-cdn-media.chatglm.cn/files/fef438ed-c789-421f-b83a-bcc4f8ca63f3.jpeg?auth_key=1896825962-b6fd7f2d48844178b983f1c21d098025-0-8ab718f8fe0fe395db27b24b0f176a3d" alt="AEGIS v2 — Autonomous Engine for Guarding, Inspecting & Securing" width="420"/>

# AEGIS v2.0

### Autonomous Engine for Guarding, Inspecting & Securing

A self-hosted security-audit pipeline that takes a Git repository URL and runs
**Scan → Triage → Remediate → Verify → Report**. Deterministic scanners set ground truth,
an LLM router interprets and drafts patches but **never adjudicates detection**, and every
mutation passes an isolated verification gate. Fixes ship as a pull request —
**AEGIS never merges and never writes to protected branches.**

[![Version](https://img.shields.io/badge/AEGIS-v2.0-00e676?style=for-the-badge&labelColor=000000)](#)
[![Next.js](https://img.shields.io/badge/Next.js-16-black?style=for-the-badge&logo=nextdotjs&logoColor=white)](#)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-black?style=for-the-badge&logo=typescript&logoColor=white)](#)
[![Runtime](https://img.shields.io/badge/Runtime-Bun-f9a03c?style=for-the-badge&logo=bun&logoColor=white)](#)

[![Store](https://img.shields.io/badge/Store-SQLite_%2B_Prisma-00e676?style=for-the-badge&labelColor=000000)](#)
[![Events](https://img.shields.io/badge/Events-Socket.io-ff1744?style=for-the-badge&logo=socketdotio&logoColor=white)](#)
[![Core](https://img.shields.io/badge/Core-FAIL_CLOSED-00e676?style=for-the-badge&labelColor=000000)](#)
[![Delivery](https://img.shields.io/badge/Delivery-PR_ONLY-ff1744?style=for-the-badge&labelColor=000000)](#)

**[Quick start](#quick-start) · [Configuration](#configuration-environment) · [Running an audit](#running-an-audit) · [Pipeline](#pipeline) · [Layout](#repository-layout) · [Sandbox](#sandbox--docker) · [Formal verification](#formal-verification-the-fail-closed-core-proven) · [Safety](#safety-guarantees)**

<br/>

| **RESOLVE** | **CLONE** | **SCAN** | **TRIAGE** | **REMEDIATE** | **VERIFY** | **REPORT** |
|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| URL → pinned commit | exact SHA, shallow | 5 normalized drivers | LLM router + heuristics | patch drafts, 3 attempts max | 4 sandbox gates | MD / HTML / PDF + PR payload |

</div>

---

## Why AEGIS

Two modes, chosen at run time: **`report-only`** and **`auto-fix`** (with sandbox verification).

| Principle | What it means |
|---|---|
| **Deterministic ground truth** | Scanners decide detection. The LLM interprets, classifies and drafts — it never adjudicates whether a finding is real. |
| **Fail-closed everywhere** | Redaction, the budget guard and the decision gate deny by default; every terminal path is model-checked (see [formal verification](#formal-verification-the-fail-closed-core-proven)). |
| **PR-only delivery** | Never merges, never writes to protected branches. Critical fixes escalate for mandatory human review. |
| **Replayable runs** | An append-only event store records every scan, prompt, response, patch and test result — each decision with reasoning and confidence. |
| **Honest degradation** | No network, no LLM, no Docker? The engine falls back deterministically and records exactly what degraded (`LLM_DEGRADED` events). |

## Quick start

Requirements: Node 20+/Bun 1.1+, Python 3.12 (sandbox test gate), SQLite (bundled).

```bash
bun install                 # install dependencies
cp .env.example .env        # configure (see below)
bun run db:push             # create the SQLite schema at db/custom.db
bun run dev                 # start the console on http://localhost:3000
```

The realtime event stream (`mini-services/aegis-realtime`, Socket.io on :3001) and the Caddy
gateway (:81 → :3000) are started by the hosting environment. In a plain deployment, run
`bun run dev` inside `mini-services/aegis-realtime` as well and front both with any reverse proxy.

## Configuration (environment)

| Variable | Purpose | Default |
|---|---|---|
| `DATABASE_URL` | SQLite file URL for the event store + findings store | `file:.../db/custom.db` |
| `GROQ_API_KEY` | Optional OpenAI-compatible key (Groq). Empty = self-hosted deterministic engine | unset |
| `GROQ_MODEL` | Model id (whitelist in `src/lib/aegis/groq.ts`) | `llama-3.3-70b-versatile` |
| `AEGIS_BRIDGE_TOKEN` | Shared secret for the realtime /broadcast bridge (fail-closed when unset) | unset |
| `AEGIS_NOTIFIER` | Pluggable notifier for Critical alerts (default `console` = console + run-log event) | `console` |

Runtime overrides (key, model, budgets, protected paths) can also be set from the console's
Settings dialog — they are stored in the `Setting` table and take precedence over the environment.

## Running an audit

1. **Web console (recommended):** open `/`, paste a repository URL into the launcher — the audit
   starts automatically (paste-to-audit; toggleable), streams live through the seven stages, and
   produces the report center (Markdown / HTML / PDF export / PR payload).
2. **CLI:** `scripts/aegis scan <repoUrl> [--mode auto-fix|report-only] [--wait]` — see
   `scripts/aegis help` for `runs`, `status`, `report`, `escalations`, `stats`.
3. **CI:** `.github/workflows/aegis.yml` — scheduled or manual dispatch, multi-repo matrix,
   bounded polling, report artifacts. Set `AEGIS_ENDPOINT` + `AEGIS_TOKEN` (read + PR-creation
   scope only) as repository secrets.

### Built-in targets

Targets: any public (or credential-accessible) GitHub URL — shallow-cloned and pinned to an exact
commit — or the bundled fixtures:

- `sample://vuln-blog` — Flask app with ~30 planted issues: hardcoded AWS/Stripe/DB secrets,
  SQL injection (f-string + concatenation), command injection (`os.system`, `subprocess` with
  `shell=True`), weak MD5 hashing, insecure `pickle`/`yaml.load`, TLS verification disabled,
  CVE-pinned dependencies (flask 0.12.2, pyyaml 3.12, ...), an unhandled exception, unclosed
  files, and an offline pytest suite (`tests/test_smoke.py`).
- `sample://clean-service` — mostly-clean payments service with three residual hygiene findings
  and one documented false positive.

## Pipeline

```
RESOLVE → CLONE (pinned SHA) → SCAN → TRIAGE → REMEDIATE → VERIFY → REPORT
```

- **Scan** — pluggable driver harness (gitleaks, bandit, semgrep, pip-audit/OSV semantics —
  vendored TypeScript drivers behind one normalized finding schema) plus the vendored Cloudflare
  `security-audit-skill` six-phase source audit; cross-tool dedup with corroboration. Coverage and
  blind spots are reported per scan.
- **Triage** — model-agnostic LLM router (Groq → platform bridge → deterministic heuristic
  fallback): severity classification, false-positive suppression. Every decision records reasoning
  + confidence. The LLM never decides detection ground truth. Any upgrade to Critical fires the
  pluggable notifier immediately.
- **Remediate** — patch drafting (3 attempts max, failure context fed forward), budget and
  wall-clock caps checked before every attempt; a breach escalates with full attempt history and
  the run continues.
- **Verify** — ephemeral, credential-free sandbox: apply patch (exact-match, unambiguous), run the
  repository's own pytest suite (py_compile fallback when dependencies cannot be collected
  offline), targeted re-scan of touched files (per-rule occurrence must decrease), and
  protected-path policy gate (auth-critical code is never auto-patched).
- **Report** — Markdown / HTML / PDF (print) reports with per-finding evidence, location, severity
  + SLA table, verified-patch diffs, per-rule FP tracking (>30% flagged), blind spots, KPIs
  (auto-fix rate, suppression rate, time-to-report, cost). Auto-fix runs stage one PR payload with
  per-finding rationale; Critical fixes are escalated for mandatory human review before merge.

### Cross-cutting services

- **Event-sourced run log** — append-only `Event` store; every scan, prompt, response, patch and
  test result is recorded and replayable.
- **Findings store** — lifecycle states DETECTED → TRIAGED → (SUPPRESSED \| VERIFIED \| ESCALATED \| REPORTED).
- **Policy & budget guard** — `src/lib/aegis/policy.ts` (3-attempt limit, cost ceiling, wall-clock
  ceiling, protected-path gates).
- **Secret redaction** — `src/lib/aegis/redact.ts`; secrets are masked before any external model
  call and re-bound only inside the sandbox.

## Repository layout

```
src/lib/aegis/       engine, drivers, triage, remediation, sandbox, policy, redaction, notifier, reporter
src/lib/aegis/audit/ vendored Cloudflare security-audit-skill (six-phase runner)
src/app/api/         runs, report, stats, escalations, settings routes
src/components/aegis console UI (launcher, live pipeline, findings, reports, dashboards)
prisma/schema.prisma Run / Finding / RemediationAttempt / Escalation / Event / LlmCall / Setting
samples/             vulnerable fixture repo + clean fixture repo
mini-services/       aegis-realtime (Socket.io :3001)
scripts/aegis        operator CLI (curl against the API)
skills/              vendored Cloudflare security-audit-skill (gitignored source of truth)
tests + .github/     CI workflow (GitHub Actions)
Dockerfile           sandbox image for patch verification (see below)
```

## Sandbox & Docker

The sandbox image (`Dockerfile`) pins Python 3.12 + pytest + the scanner tooling on a non-root
user. Run it with the full isolation set:

```bash
docker build -t aegis-sandbox:1.0.0 .
docker run --rm --network none --read-only --tmpfs /sandbox:rw,size=64m,exec \
  --pids-limit 64 --cpus 1 --memory 512m --security-opt no-new-privileges \
  -v "$(pwd)/repo-snapshot:/sandbox/repo" aegis-sandbox:1.0.0
```

In environments without a Docker daemon, the engine verifies patches in a local throwaway,
credential-free directory (`/tmp/aegis-sandbox/attempt-*`) with the same four gates and the same
pytest entry point. This is the mode active in the current deployment sandbox.

## Verification commands

```bash
bun run lint                       # ESLint (Next.js + TypeScript rules)
bun run test                       # vendored-skill validators + skill self-audit
bunx tsc --noEmit                  # type check
bun run verify                     # formal property checks over the security core (below)
scripts/aegis scan sample://vuln-blog --mode report-only --wait
scripts/aegis scan sample://vuln-blog --mode auto-fix --wait
scripts/aegis report <runId> --format md
```

## Formal verification (the fail-closed core, proven)

The security-critical core is checked by an explicit-state model checker that runs the project's
**own functions** as the transitions — not a reimplementation. One command re-runs every proof:

```bash
bun run verify
```

The ledger is [`verify/ledger.tsv`](verify/ledger.tsv); every row names the code it covers, the
command that re-runs it, its level, and the seeded-defect run (`verify/red/`) that proved the
check can fail. A property that has never failed proves nothing, so each one was first shown red
on a planted defect.

| Row | What holds | Level |
|---|---|---|
| `policy-attempts-bound` | the budget guard: spent never goes negative, attempts never pass the per-finding cap, the gate refuses exactly what `budgetCheck` refuses, every run terminates | exhaustive |
| `dedup-no-loss` | cross-tool dedup: no finding lost or duplicated, primary is max severity, deterministic order | exhaustive |
| `triage-fallback-floor` | the heuristic fallback (all providers down): one decision per finding, suppression only for the documented weak-hash non-security pattern, placeholder-only downgrades | exhaustive |
| `redact-fail-closed` | redaction at the egress boundary: every scanner-flagged literal (GL-007 keywords incl. `passwd`/`pwd`, AWS keys, Slack webhooks, PEM blocks) is collected and masked; benign URLs survive | exhaustive |
| `gate-fail-closed` | the decision gate end to end: no suppressed, protected-path or budget-refused finding is ever auto-remediated; every finding lands in exactly one terminal bucket | exhaustive |
| `engine-gate-wiring` | the engine actually routes through the verified gate (entry + per-attempt calls, per-finding attempt counts, all four terminal escalations) | sampled |

**What the proofs do not cover** (kept honest): each model bounds its input grid and says so in
its assumptions; the wall clock is frozen (`budgetCheck` reads `Date.now()`, checkers pin
`startedAtMs`); LLM drafting and sandbox verification are abstracted into one PASS/FAIL outcome in
the gate model — at runtime they are held to the four sandbox gates instead; orchestration,
transport and presentation code is waived in the ledger with recorded reasons. The methodology is
the [100x engineer skill](https://github.com/DeadInternetStudios/100x-engineer-skill) (MIT),
copied into `.claude/skills/` with its license and notice.

## Limitations (honest scope)

- **Language**: the runtime engine is TypeScript (Next.js 16) rather than the PRD's Python 3.12
  CLI; the deployment environment mandates it. Scanner drivers reimplement gitleaks/bandit/
  semgrep/pip-audit rule semantics in-engine (Python-first) and are pluggable; the vendored
  Cloudflare security-audit-skill audits every run as a fifth driver. The Dockerfile ships the
  native scanner stack for sandbox deployments.
- **Docker** is unavailable inside this deployment sandbox — patch verification uses the local
  ephemeral sandbox fallback described above. All four gates are identical.
- **Network-restricted deployments**: github.com and api.groq.com may be unreachable (the current
  sandbox blocks both). The engine degrades honestly: LLM routing falls back to the platform
  bridge or the deterministic heuristic engine (recorded as `LLM_DEGRADED` events), and repo
  resolution reports clear guidance after bounded retries. On a network-normal deployment, GitHub
  cloning and Groq triage activate with no code changes.
- **PR creation**: the PR payload is fully composed (title, body, verified-fix diffs,
  mandatory-review statements). Pushing a branch requires a GitHub token with read + PR-creation
  scope configured at deployment time; AEGIS never merges.
- Out of scope per PRD v1: dynamic analysis, IaC scanning, auto-merge, hosts other than GitHub.

## Safety guarantees

> [!IMPORTANT]
> - **Never merges**; never writes to protected branches; PR-only delivery.
> - Repo token scoped to **read + PR creation only**.
> - Untrusted repo code runs **only** in the isolated sandbox (no network egress, no credentials,
>   ephemeral filesystem, bounded runtime).
> - Secrets are **redacted before any external model call** (fail-closed masking).
> - Budgets are checked before every attempt — runs always terminate; a partial report is always
>   delivered.

---

<div align="center">

**AEGIS v2.0** — Scan · Triage · Remediate · Verify · Report

Deterministic ground truth · Fail-closed core · PR-only delivery

</div>
