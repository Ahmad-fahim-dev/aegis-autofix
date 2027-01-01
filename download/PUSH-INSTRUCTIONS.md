# AEGIS — Finish the repository push (rev.4, post-c3 state)

## Security first: rotate the Groq key

An old commit in the sandbox history (`62d4e20`, ~Nov 2026) contains a real
`GROQ_API_KEY` in a tracked `.env`. It was removed from tracking later
(`31a11fb`), but it still exists in the raw sandbox history and in any bundle
made from it. Consequences:

1. **Rotate the key** at console.groq.com → API Keys. The sandbox engine already
   degrades to the deterministic fallback when the key is invalid, so rotation
   costs nothing.
2. **Never force-push the raw sandbox history** to GitHub (neither main nor a
   branch) — that publishes the key.
3. The original `aegis-sandbox-main.bundle` was deleted from the sandbox and
   replaced by `aegis-sandbox-history-clean.bundle` (same history with every
   historical `.env` blob filtered out, verified secret-free). It is gitignored
   (`*.bundle`) and must never be committed. If you want the full history
   locally, clone from the CLEAN bundle only.

## What is already on GitHub (no action needed)

- **safe-anything resolution core** — PRs #9/#10, byte-verified: `src/lib/aegis/remediate.ts`,
  `audit/runner.ts`, `audit/findings.ts`, `drivers/bandit.ts`, `src/app/layout.tsx`,
  `.safe-anything-baseline.json` (frozen zero state), `.safe-anything-ignore`,
  `package.json` (`audit:hygiene` release gate), `next.config.ts`, `eslint.config.mjs`,
  `mini-services/*`, `samples/clean-service/*`.
- **First content-sync batch** — PR #11 chunks (sync plan, coverage fixtures, small core files).
- **Key config files** — PR #13 (`sync/c1-core`): `.gitignore` (with `*.bundle` rule),
  `prisma/schema.prisma`, `scripts/dev-services.sh`, this file (rev.3).
- **ARTEX API routes + unslop-text xml.mjs** — PR #14 (`sync/c2-final`).
- **Verify integrity unit + doc/config corrections** — PR #15 (`sync/c3-priority`, 2027-01-02).
  Every file below was verified byte-identical to the sandbox tree by git blob SHA
  before the merge:
  - `verify/ledger.tsv` (35 rows incl. both ARTEX proofs) + `verify/check-dedup.ts`,
    `check-triage.ts`, `check-gate.ts`, `check-redact.ts` — the `safe-anything:ignore`
    fixture annotations are restored on every checker.
  - `README.md` — ARTEX integration section, both ARTEX proof rows, the
    three-residual-findings clean-service wording.
  - `prisma/schema.prisma` — full ARTEX models, byte-exact (spacing and comments).
  - `src/components/ui/chart.tsx` — the `safe-anything:ignore` comment on the theme-CSS
    style tag.
  - `src/app/api/artex/tasks/[id]/step/route.ts` — byte-exact.

## What remains to push

### 1. CI workflow files — blocked by the App token (web upload, ~2 minutes)

The connected GitHub App cannot write `.github/workflows/*` (needs the
`workflows` permission; the tree API returns 403). Add both through the GitHub
web editor (repo → Add file → Create new file, paste, commit to main):

- `.github/workflows/safe-anything.yml` — **the most important remaining item**: the
  repo-hygiene release gate (safe-anything@1.2.1, fail-on-high against the frozen
  baseline, fail-closed on scanner failure). Its dependencies are already on main
  (`.safe-anything-baseline.json`, `.safe-anything-ignore`, the `audit:hygiene` script).
- `.github/workflows/aegis.yml` — engine client CI (dispatch/schedule only; inert
  until the `AEGIS_ENDPOINT`/`AEGIS_TOKEN` secrets exist).

Both files are in the sandbox at `.github/workflows/`; copy them verbatim.

### 2. Binaries — web upload only (the API transport corrupts binaries)

Upload through repo → Add file → Upload files (web upload commits byte-exact):

| File | Bytes |
|---|---|
| `download/AEGIS-safe-anything-audit-report.docx` | 22,988 |
| `download/AEGIS-safe-anything-audit-report.pdf` | 262,265 |
| `download/ARTEX-Integration-Audit-and-Plan.docx` | 26,641 |
| `download/ARTEX-Integration-Audit-and-Plan.pdf` | 291,927 |
| `download/safe-anything-Resolution-Report.docx` | 20,910 |
| `download/safe-anything-Resolution-Report.pdf` | 192,653 |
| `public/favicon.ico` | 831 |

### 3. Large / clustered text — clean-bundle path (covers everything at once)

~1.1 MB of text still differs. The ARTEX UI cluster must land together
(`src/app/page.tsx` imports `artex-console.tsx`; `command-palette.tsx` adds the
ARTEX view), so chunked pushes stop paying off at this size. From any machine
with git credentials for the repo:

```bash
git clone aegis-sandbox-history-clean.bundle aegis-local
cd aegis-local
git remote add origin https://github.com/Ahmad-fahim-dev/aegis-autofix.git
git push origin main:aegis-sandbox-main
```

Then open a PR from `aegis-sandbox-main` into `main` (merge with unrelated
histories). The clean bundle's tree equals the sandbox tree, so every
overlapping file resolves to the already-verified content.

What this last chunk covers (the complete remaining delta):

- **ARTEX implementation**: `src/lib/aegis/artex/*` (store, orchestrator, gate,
  graph, scope, auditRunner), `src/components/aegis/artex-*` (console, approvals,
  coverage, api, types), `tests/artex-roundtrip-body.ts`, `verify/check-artex-*`,
  `verify/artex-memory-store.ts`, `verify/red/artex-*.txt`
- **ARTEX UI cluster** (must land together): `src/app/page.tsx`,
  `src/components/aegis/command-palette.tsx`
- `bun.lock`, `download/safe-anything-baseline-111-findings.json`,
  `docs/ARTEX-Integration-Audit-and-Plan.md`, `verify/history.tsv` (+34 rows)
- `skills/security-audit/*` methodology docs (13 files)
- report-generation and ops scripts (15 files under `scripts/`)
- 14 transport-mangled skill-lib files under `.claude/skills/` (unslop-text lib,
  100x assets — the remote copies carry `\\`→`\` transport damage)

## After pushing

- Once `.github/workflows/safe-anything.yml` lands, the `safe-anything-hygiene`
  workflow gates every push/PR: it re-scans with safe-anything@1.2.1 against the
  frozen baseline and fails on any new high/critical finding (fail-closed,
  including scanner failure). It needs OSV.dev reachable from the runner.
- `aegis.yml` is dispatch/schedule-only and needs the `AEGIS_ENDPOINT` /
  `AEGIS_TOKEN` repo secrets before use — safe to ignore until then.
- File mode bits: files created via the API are mode 644; sandbox scripts carry
  755 locally. This is cosmetic — CI invokes everything through
  `bun run <script>` / `bash <script>`, which ignores the exec bit.
