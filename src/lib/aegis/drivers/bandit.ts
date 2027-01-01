// Bandit-style driver — Python bug & misuse detection (deterministic ground truth)
import type { RawFinding, RepoFile } from "../types"
import { extractFunctionBlocks, runLineRules, type LineRule } from "./shared"

const RULES: LineRule[] = [
  {
    ruleId: "B-101",
    category: "code-injection",
    severity: "HIGH",
    title: "Use of eval() with dynamic input",  // safe-anything:ignore code.eval
    description:
      "eval() executes arbitrary Python. If the argument derives from user input this becomes direct remote code execution. Use ast.literal_eval for data, or restructure.",  // safe-anything:ignore code.eval
    test: (l) => /\beval\s*\(/.test(l) && !/^\s*#/.test(l),
    fixHint: "Replace eval with ast.literal_eval when the input is data, otherwise remove.",
  },
  {
    ruleId: "B-102",
    category: "code-injection",
    severity: "HIGH",
    title: "Use of exec() with dynamic input",
    description:
      "exec() compiles and executes arbitrary code at runtime. Any untrusted origin of the argument yields remote code execution.",
    test: (l) => /\bexec\s*\(/.test(l) && !/^\s*#/.test(l),
    fixHint: "Remove exec() and parse configuration with a safe structured format.",
  },
  {
    ruleId: "B-301",
    category: "insecure-deserialization",
    severity: "HIGH",
    title: "Insecure deserialization via pickle",
    description:
      "pickle.loads executes arbitrary code during deserialization of untrusted payloads. This is a classic remote-code-execution vector; use a safe data format (JSON) instead.",
    test: (l) => /pickle\.(load|loads|Unpickler)\s*\(/.test(l),
    fixHint: "Replace pickle with JSON (or another non-executable data format).",
  },
  {
    ruleId: "B-506",
    category: "insecure-deserialization",
    severity: "HIGH",
    title: "Unsafe yaml.load without SafeLoader",
    description:
      "yaml.load() without SafeLoader can construct arbitrary Python objects, enabling code execution from malicious YAML. Use yaml.safe_load().",
    test: (l) => /yaml\.load\s*\(/.test(l) && !/SafeLoader|safe_load/i.test(l),
    fixHint: "Replace yaml.load(x) with yaml.safe_load(x).",
  },
  {
    ruleId: "B-603",
    category: "command-injection",
    severity: "HIGH",
    title: "Use of os.system",
    description:
      "os.system runs a command through the shell. String-concatenated arguments allow command injection; prefer subprocess with argument lists and shell=False.",
    test: (l) => /\bos\.system\s*\(/.test(l),
    fixHint: "Replace with subprocess.run([...]) using an argument list.",
  },
  {
    ruleId: "B-602",
    category: "command-injection",
    severity: "HIGH",
    title: "subprocess call with shell=True",
    description:
      "Passing shell=True with a string command enables shell metacharacter injection when any fragment is untrusted. Use argument lists with shell=False.",
    test: (l) => /shell\s*=\s*True/.test(l) && /subprocess|Popen|call|run|check/i.test(l),
    fixHint: "Use an argument list and set shell=False.",
  },
  {
    ruleId: "B-324",
    category: "weak-crypto",
    severity: "MEDIUM",
    title: "Use of weak hash function (md5/sha1)",
    description:
      "MD5 and SHA-1 are broken for collision resistance. For security purposes (passwords, signatures, tokens) use SHA-256 or an argon2/bcrypt password hash.",
    test: (l) => /hashlib\.(md5|sha1)\s*\(/.test(l),
    fixHint: "Replace with hashlib.sha256 (or a dedicated password hash for credentials).",
  },
  {
    ruleId: "B-113",
    category: "weak-transport",
    severity: "HIGH",
    title: "TLS certificate verification disabled",
    description:
      "verify=False disables TLS peer verification, enabling machine-in-the-middle attacks on outbound HTTPS calls. Remove the flag or pass a CA bundle.",  // safe-anything:ignore code.tls-verify-off
    test: (l) => /verify\s*=\s*False/.test(l),
    fixHint: "Remove verify=False (or supply a trusted CA bundle).",  // safe-anything:ignore code.tls-verify-off
  },
  {
    ruleId: "B-110",
    category: "swallowed-exception",
    severity: "MEDIUM",
    title: "Except handler silences the error with pass",
    description:
      "The exception handler discards the error with `pass`, hiding failures from logs and monitoring. Log the exception and handle it explicitly.",
    test: (l, f, lineNo) => {
      if (/except[^:]*:.*\bpass\b/.test(l)) return true
      if (!/^\s*except\s*[^:]*:\s*$/.test(l)) return false
      const next = (f.lines[lineNo] ?? "").trim()
      return next === "pass"
    },
    fixHint: "Log the exception (logging.warning) instead of silently passing.",
  },
  {
    ruleId: "B-201",
    category: "hygiene",
    severity: "MEDIUM",
    title: "Use of insecure tempfile.mktemp",
    description:
      "tempfile.mktemp is deprecated and racy — the returned name can be claimed by an attacker between creation and use. Use NamedTemporaryFile.",
    test: (l) => /tempfile\.mktemp\s*\(/.test(l),
    fixHint: "Replace with tempfile.NamedTemporaryFile(delete=False).name.",
  },
  {
    ruleId: "B-501",
    category: "hygiene",
    severity: "MEDIUM",
    title: "Flask / server debug mode enabled",
    description:
      "Running with debug=True exposes the interactive debugger (Werkzeug), which permits arbitrary code execution from the browser if reachable in production.",
    test: (l) => /debug\s*=\s*True/i.test(l) && !/^\s*#/.test(l),
    fixHint: "Set debug=False and drive debugging via a config flag.",
  },
  {
    ruleId: "B-404",
    category: "resource-leak",
    severity: "MEDIUM",
    title: "File opened without context manager (resource leak)",
    description:
      "open() is called without `with` and without a matching close(), so the descriptor leaks on exceptions. Use a context manager.",
    test: (l, f, lineNo) => {
      if (!/\bopen\s*\(/.test(l) || /\bwith\s+/.test(l) || /^\s*#/.test(l)) return false
      // skip when closed within the following lines
      for (let k = lineNo - 1; k < Math.min(f.lines.length, lineNo + 12); k++) {
        if (/\.close\s*\(/.test(f.lines[k])) return false
      }
      return true
    },
    fixHint: "Wrap in `with open(...) as f:`.",
  },
]

// Context rule: random.* used to build tokens/passwords -> HIGH
function scanRandomForSecurity(file: RepoFile): RawFinding[] {
  const out: RawFinding[] = []
  const blocks = extractFunctionBlocks(file.lines)
  for (const block of blocks) {
    const securityContext = /token|password|secret|otp|nonce|session|key|salt/i.test(block.name)
    if (!securityContext) continue
    for (let i = 0; i < block.lines.length; i++) {
      const line = block.lines[i]
      if (/random\.(choice|randint|randrange|random)\s*\(/.test(line)) {
        const lineNo = block.startLine + i
        out.push({
          tool: "bandit",
          ruleId: "B-311",
          category: "weak-randomness",
          severity: "HIGH",
          title: "Non-cryptographic random used for security value",
          description:
            `Function ${block.name}() builds a security-sensitive value with the Mersenne Twister PRNG, which is predictable. Use the secrets module for tokens and passwords.`,
          filePath: file.path,
          line: lineNo,
          evidence: block.lines
            .map((ln, idx) => `${block.startLine + idx}\t${ln}`)
            .join("\n"),
          fixHint: "Replace with secrets.token_hex / secrets.choice.",
        })
        break
      }
    }
  }
  return out
}

export function scanBandit(files: RepoFile[]): RawFinding[] {
  const out: RawFinding[] = []
  for (const f of files) {
    if (!f.path.endsWith(".py")) continue
    out.push(...runLineRules(f, RULES, "bandit"))
    out.push(...scanRandomForSecurity(f))
  }
  // de-duplicate lines this driver already reported
  const seen = new Set<string>()
  return out.filter((r) => {
    const key = `${r.filePath}:${r.line}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
