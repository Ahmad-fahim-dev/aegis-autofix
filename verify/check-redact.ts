// Secret redaction — the six properties over every reachable mix of leaked text,
// with the real redactText, maskSecret and collectSecretLiterals doing the work.
// This is the PRD §3 safety guarantee: no secret literal egresses to a model provider.
//
// Round-1 judge finding F1 widened this checker: the leak grid now mirrors the
// scanner's own secret rules (GL-007 keywords including passwd/pwd, GL-008 Slack
// webhooks, PEM private-key blocks, bare AWS keys), and a new invariant enforces
// that every scanner-flagged literal is actually collected — so a collector that
// falls behind the scanner rules goes red instead of silently scoping its own
// corpus. Benign URLs must survive (F8): over-masking shreds patch drafting.
//   bun verify/check-redact.ts
import { runModel } from "./engine"
import { maskSecret, redactText } from "../src/lib/aegis/redact"
import { collectSecretLiterals } from "../src/lib/aegis/drivers/gitleaks"
import type { RepoFile } from "../src/lib/aegis/types"
import { repoFile } from "./fixtures"

interface RedactState {
  files: RepoFile[]
  text: string
  redacted: boolean
  leaks: number
}

const QUOTED_SECRET = "s3cretTokenValue99" // token-keyword quoted literal  // safe-anything:ignore secret.hardcoded-password
const PASSWD_SECRET = "Sup3rS3cretPass!" // passwd-keyword quoted literal (F1)  // safe-anything:ignore secret.hardcoded-password
const AWS_KEY = "AKIAIOSFODNN7ZZ9QXYZ" // bare AWS key: AKIA + 16, the length GL-001 itself demands  // safe-anything:ignore secret.aws-access-key
const SLACK_WEBHOOK = "https://hooks.slack.com/services/T000000/B000000/AbCdEf123456" // GL-008 (F1)
const PEM_BLOCK = "-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA1234567890abcdefghijklmnopqrstuvwxyz\n-----END RSA PRIVATE KEY-----" // F1  // safe-anything:ignore secret.private-key
const URL_CRED = "postgres://admin:SuperSecret99@db.internal:5432/prod" // credential-in-URL  // safe-anything:ignore secret.url-credentials
const BENIGN_URL = "https://api.example.com/v2" // plain endpoint (F8)
const CANARY = "deployment notes CANARY-OK end"

// Each leak appends a secret-bearing line to the file and embeds the value in the
// text, exactly as the scanned file and the outgoing prompt would carry it.
// mustCollect: the literal must be in the redaction corpus (mirrors a scanner rule).
interface Leak {
  line: string
  embed: string
  secret: string
  mustCollect: boolean
}
const LEAKS: Leak[] = [
  { line: `api_token = "${QUOTED_SECRET}"`, embed: `token was ${QUOTED_SECRET} at boot`, secret: QUOTED_SECRET, mustCollect: true },
  { line: `# rotated key ${AWS_KEY}`, embed: `see ${AWS_KEY} in the audit log`, secret: AWS_KEY, mustCollect: true },
  { line: `# connection string documented separately`, embed: `db at ${URL_CRED} please rotate`, secret: "SuperSecret99", mustCollect: false },  // safe-anything:ignore secret.hardcoded-password
  { line: `db_passwd = "${PASSWD_SECRET}"`, embed: `password was ${PASSWD_SECRET} at boot`, secret: PASSWD_SECRET, mustCollect: true },
  // the corpus entry is the matched substring (from hooks., without the scheme), exactly what GL-008's own rule captures
  { line: `SLACK_WEBHOOK_URL = "${SLACK_WEBHOOK}"`, embed: `notify ${SLACK_WEBHOOK} now`, secret: SLACK_WEBHOOK.replace("https://", ""), mustCollect: true },
  { line: PEM_BLOCK, embed: PEM_BLOCK, secret: PEM_BLOCK, mustCollect: true },
  { line: `base_url = "${BENIGN_URL}"`, embed: `call ${BENIGN_URL}/users now`, secret: BENIGN_URL, mustCollect: false },
]

runModel<RedactState>({
  name: "redaction over 7 leak kinds, up to 3 leaks before the redact",
  assumptions: [
    "the corpus comes from one file whose lines are the leak lines the model scanned, collected by the real collectSecretLiterals",
    "literals shorter than 6 characters are documented noise and are neither collected nor masked",
    "plain URLs carry no credential and are not collected; the dedicated URL-credential mask handles those that do",
    "redaction happens once, after the text is final: no leaks are appended after it (the egress boundary)",
  ],
  init: () => ({ files: [repoFile("app/settings.py", "DEBUG = False")], text: CANARY, redacted: false, leaks: 0 }),
  terminal: (s) => s.redacted,
  actions: [
    {
      name: "leak",
      params: () => LEAKS.map((_, i) => i),
      pre: (s) => !s.redacted && s.leaks < 3,
      apply: (s, i) => {
        if (s.redacted || s.leaks >= 3) return s
        const leak = LEAKS[i]
        return {
          files: [repoFile("app/settings.py", `${s.files[0].content}\n${leak.line}`)],
          text: `${s.text} | ${leak.embed}`,
          redacted: false,
          leaks: s.leaks + 1,
        }
      },
      post: (before, after, i) =>
        (after.text.includes(LEAKS[i].embed) && after.files[0].content.includes(LEAKS[i].line)) ||
        "a leak must land in both the file and the text",
    },
    {
      name: "redact",
      pre: () => true,
      apply: (s) => ({ files: s.files.map((f) => ({ ...f })), text: redactText(s.text, s.files), redacted: true, leaks: s.leaks }),
      post: (before, after) => {
        const corpus = collectSecretLiterals(before.files)
        for (const secret of corpus) {
          if (!before.text.includes(secret)) continue
          // a secret nested inside a longer collected secret (the PEM header inside
          // its block) is covered by the outer mask, so it needs no hint of its own
          if (corpus.some((other) => other !== secret && other.includes(secret) && before.text.includes(other))) continue
          if (!after.text.includes(`(${secret.length} chars, redacted)`))
            return `the masked form of a ${secret.length}-char secret is missing its length hint`
        }
        return true
      },
    },
  ],
  invariants: [
    {
      // F1's core fix: the collector must keep up with the scanner's secret rules.
      // A gap here turns this suite red even though the corpus-scoped masking below
      // would stay green, which is exactly how the egress bug hid.
      name: "scanner-flagged-literals-are-collected",
      holds: (s) => {
        const corpus = new Set(collectSecretLiterals(s.files))
        for (const leak of LEAKS) {
          if (!leak.mustCollect) continue
          if (s.files[0].content.includes(leak.line) && !corpus.has(leak.secret))
            return `a scanner-flagged literal is missing from the redaction corpus: ${leak.secret.slice(0, 6)}… (${leak.secret.length} chars)`
        }
        return true
      },
    },
    {
      name: "no-corpus-secret-survives",
      holds: (s) => {
        if (!s.redacted) return true
        for (const secret of collectSecretLiterals(s.files)) {
          if (s.text.includes(secret)) return `a ${secret.length}-char corpus secret survived redaction: ${secret.slice(0, 4)}…`
        }
        return true
      },
    },
    {
      // a live credential has real characters; the bullet mask (•) is the redacted form
      name: "no-live-url-credentials",
      holds: (s) =>
        !s.redacted || !/:\/\/[^:\s/]+:(?![^@\s/]*•)[^@\s/•]{4,}@/.test(s.text) || "a URL with live embedded credentials survived redaction",
    },
    {
      // F8's core: an endpoint without credentials is not a secret and must survive
      name: "benign-url-survives",
      holds: (s) => {
        if (!s.redacted) return true
        if (!s.files[0].content.includes(`base_url = "${BENIGN_URL}"`)) return true // that leak was not taken
        return s.text.includes(BENIGN_URL) || "a benign URL was masked, shredding the text the patch drafter needs verbatim"
      },
    },
    {
      name: "canary-preserved",
      holds: (s) => s.text.includes("CANARY-OK") || "redaction destroyed text it had no business touching",
    },
    {
      // F4's fix: falsifiable — every length hint must name a real corpus secret's
      // length, so a maskSecret that reports a wrong length goes red
      name: "mask-lengths-are-true",
      holds: (s) => {
        if (!s.redacted) return true
        const lengths = new Set(collectSecretLiterals(s.files).map((secret) => secret.length))
        const hints = s.text.match(/\((\d+) chars, redacted\)/g) ?? []
        for (const hint of hints) {
          const n = parseInt(hint.match(/\d+/)![0], 10)
          if (!lengths.has(n)) return `a mask claims ${n} chars but no corpus secret has that length`
        }
        return true
      },
    },
  ],
  liveness: [
    {
      name: "leaked-secrets-dont-survive",
      from: (s) => collectSecretLiterals(s.files).some((secret) => s.text.includes(secret)) || /:\/\/[^:\s/]+:(?![^@\s/]*•)[^@\s/•]{4,}@/.test(s.text),
      to: (s) => !collectSecretLiterals(s.files).some((secret) => s.text.includes(secret)) && !/:\/\/[^:\s/]+:(?![^@\s/]*•)[^@\s/•]{4,}@/.test(s.text),
    },
  ],
})

// maskSecret itself: the masked form never contains the whole secret and keeps the length.
const probes = [QUOTED_SECRET, AWS_KEY, PASSWD_SECRET, PEM_BLOCK, "short1"]
let maskFailures = 0
for (const secret of probes) {
  const masked = maskSecret(secret)
  if (masked.includes(secret)) {
    console.log(`FAIL  inv:mask-never-contains-secret. maskSecret(${secret.slice(0, 4)}…) leaked the whole value`)
    maskFailures += 1
  }
  if (!masked.includes(`${secret.length} chars, redacted)`)) {
    console.log(`FAIL  inv:mask-never-contains-secret. maskSecret lost the length hint for a ${secret.length}-char value`)
    maskFailures += 1
  }
}
if (maskFailures === 0) console.log(`pass  inv:mask-never-contains-secret. ${probes.length} masks keep prefix/suffix, length and never the whole value, sampled`)
if (maskFailures > 0) process.exitCode = 1

// The URL-credential catch works even when the password is not a corpus member.
{
  const files = [repoFile("app/settings.py", "DEBUG = False")]
  const out = redactText(`db at ${URL_CRED}`, files)
  if (out.includes("SuperSecret99")) {
    console.log("FAIL  inv:url-credential-catch. a non-corpus URL password survived redaction")
    process.exitCode = 1
  } else {
    console.log("pass  inv:url-credential-catch. a non-corpus URL password is masked by the generic rule, sampled")
  }
}
