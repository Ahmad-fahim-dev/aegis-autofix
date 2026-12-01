# AEGIS · skills/security-audit

Vendored from [cloudflare/security-audit-skill](https://github.com/cloudflare/security-audit-skill)
(commit at vendor time), MIT License © 2025-2026 Cloudflare, Inc. — see `LICENSE`.

## Why it is vendored

AEGIS embeds this skill as a first-class backend capability:

1. **SCAN driver** — `src/lib/aegis/drivers/audit.ts` runs a deterministic
   source-first hunter implementing the skill's attack classes
   (`ATTACK-CLASSES.md`) on every repository a run scans. Findings join the
   unified AEGIS pipeline (dedup → triage → remediate → verify → report).
2. **Full audit mode** — `src/lib/aegis/audit/` implements the skill's
   six-phase workflow (reconnaissance → coverage-ledger hunting waves →
   candidate validation → structured output → independent record
   verification → target-neutral report) and **gates its own output with the
   vendored Cloudflare validators** (`validate-findings.cjs`,
   `validate-coverage-ledger.cjs`) executed via child process.
3. **Test suite** — `bun run test` runs the vendored validator test suites
   (`node --test skills/security-audit/`) **and** a full audit pass whose
   `findings.json` + `coverage-ledger.json` must pass both validators.

Trigger a full self-audit of the AEGIS repository from the console
(Self-Audit) or the backend: `POST /api/audit`.
CLI: `bun run audit`.

## Layout

| File | Role |
|---|---|
| `SKILL.md` | Methodology contract (operating modes, evidence bar, phases) |
| `RECONNAISSANCE.md` | Phase 1 — source map, trust boundaries, coverage ledger |
| `HUNTING.md` | Phase 2 — coverage-led hunting waves |
| `ATTACK-CLASSES.md` | Ordinary attack classes + companion routing |
| `*.md` companions | Domain deep-dives routed per attack class |
| `VALIDATION-AND-REPORTING.md` | Phases 3-6 — validation, findings.json, reports |
| `report-schema.json` | The `findings.json` verdict contracts (enforced) |
| `validate-findings.cjs` | Cloudflare validator — runs in AEGIS backend |
| `validate-coverage-ledger.cjs` | Cloudflare validator — runs in AEGIS backend |
| `*.test.cjs` | Cloudflare's own validator tests — run by `bun run test` |

Unmodified from upstream except this README.
