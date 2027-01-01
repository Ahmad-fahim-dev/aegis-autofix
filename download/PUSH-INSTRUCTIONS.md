# AEGIS — Finish the repository push

## Security first: rotate the Groq key

An old commit in the sandbox history (`62d4e20`, ~Nov 2026) contains a real
`GROQ_API_KEY` in a tracked `.env`. It was removed from tracking later
(`31a11fb`), but it still exists in local git history and in the ORIGINAL
`aegis-sandbox-main.bundle`. Consequences:

1. **Rotate the key** at console.groq.com → API Keys. The sandbox engine already
   degrades to the deterministic fallback when the key is invalid, so rotation
   costs nothing.
2. **Never force-push the raw sandbox history** to GitHub (neither main nor a
   branch) — that publishes the key. The earlier "Option A / Option B" from the
   first version of this file are withdrawn for exactly this reason.
3. The original `aegis-sandbox-main.bundle` was deleted from the sandbox and
   replaced by `aegis-sandbox-history-clean.bundle` (same history with every
   historical `.env` blob filtered out, verified secret-free). If you want the
   full 61-commit history locally, clone from the CLEAN bundle only.

## What is already on GitHub (no action needed)

- **safe-anything resolution core** — PR #9 + squash PR #10, byte-verified:
  `src/lib/aegis/remediate.ts`, `audit/runner.ts`, `audit/findings.ts`,
  `drivers/bandit.ts`, `src/app/layout.tsx`, `.safe-anything-baseline.json`
  (frozen zero state), `.safe-anything-ignore`, `package.json` (`audit:hygiene`
  release gate), `next.config.ts`, `eslint.config.mjs`, `mini-services/*`,
  `samples/clean-service/*`.
- **First content-sync batch** — PR #11 chunks (17+ files: sync plan, coverage
  fixtures, small core files).
- **Key config files** — PR #13 from `sync/c1-core` (2027-01-01):
  `.gitignore` (corrected, `*.bundle` ignore rule), `prisma/schema.prisma`
  (full ARTEX orchestration models), `scripts/dev-services.sh` (sandbox recycle
  recovery), `download/PUSH-INSTRUCTIONS.md` (this file).

## What remains to push

The sandbox tree still differs from the remote in ~70 text files and 8 binary
or special files. Two paths to finish:

### Fast path: web upload (recommended for the 8 special files)

GitHub's contents API mangles binaries (docx/pdf/ico), and the findings JSON
carries 6900-character lines the transport truncates. The CI workflow files
are blocked from the App (needs the `workflows` permission). Add ALL of these
with the GitHub web editor (repo → Add file → Upload files — web upload
commits files byte-exact):

- `.github/workflows/safe-anything.yml` (CI hygiene gate — **most important**)
- `.github/workflows/aegis.yml` (engine client CI)
- `download/AEGIS-safe-anything-audit-report.docx` (safe-anything audit, 111 findings → 0)
- `download/AEGIS-safe-anything-audit-report.pdf`
- `download/ARTEX-Integration-Audit-and-Plan.docx`
- `download/ARTEX-Integration-Audit-and-Plan.pdf`
- `download/safe-anything-Resolution-Report.docx`
- `download/safe-anything-Resolution-Report.pdf`
- `public/favicon.ico`
- `download/safe-anything-baseline-111-findings.json` (111-finding audit snapshot)

### Bulk path: clean bundle push (covers ALL remaining files)

The clean bundle contains the complete tree. From any machine with git
credentials for the repo:

```bash
git clone aegis-sandbox-history-clean.bundle aegis-local
cd aegis-local
git remote add origin https://github.com/Ahmad-fahim-dev/aegis-autofix.git
git push origin main:aegis-sandbox-main
```

Then open a PR from `aegis-sandbox-main` into `main` and merge (GitHub offers
"merge with unrelated histories"). Or, to replace the API-chunk history
entirely:

```bash
git push --force-with-lease origin main:main
```

The clean bundle's tree equals the sandbox tree minus the old bundle file,
so nothing is lost. Overlapping files (already synced via API) are
byte-identical and resolve cleanly.

## After pushing

- Once `.github/workflows/safe-anything.yml` lands, the `safe-anything-hygiene`
  workflow gates every push/PR: it re-scans with `safe-anything@1.2.1` against
  the frozen baseline and fails on any new high/critical finding (fail-closed,
  incl. scanner failure). It needs OSV.dev reachable from the runner.
- `aegis.yml` (engine client) is dispatch/schedule-only and needs the
  `AEGIS_ENDPOINT` / `AEGIS_TOKEN` repo secrets before use — safe to ignore
  until then.
- File mode bits: files created via the API are mode 644; sandbox scripts carry
  755 locally. This is cosmetic — CI invokes everything through
  `bun run <script>` / `bash <script>`, which ignores the exec bit.
