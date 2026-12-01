// pip-audit + OSV-Scanner style driver — vulnerable dependency (CVE) detection
import type { RawFinding, RepoFile } from "../types"
import { cmpVersion } from "./shared"

interface CveEntry {
  pkg: string
  fixVersion: string
  cve: string
  severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW"
  title: string
  description: string
}

// Embedded advisory corpus (mirrors public OSV/GHSA data for the demo corpus)
const ADVISORIES: CveEntry[] = [
  {
    pkg: "flask",
    fixVersion: "1.0",
    cve: "CVE-2019-1010083",
    severity: "HIGH",
    title: "Flask <1.0 unbounded JSON memory consumption (DoS)",
    description:
      "Flask before 1.0 processes JSON request bodies without a size limit, allowing memory-exhaustion denial of service against the service process.",
  },
  {
    pkg: "requests",
    fixVersion: "2.20.0",
    cve: "CVE-2018-18074",
    severity: "HIGH",
    title: "requests <2.20.0 leaks Authorization header on redirects",
    description:
      "requests before 2.20.0 forwards the Authorization header to a different host on redirect, leaking credentials to third parties.",
  },
  {
    pkg: "pyyaml",
    fixVersion: "5.1",
    cve: "CVE-2017-18342",
    severity: "HIGH",
    title: "PyYAML <5.1 executes arbitrary code via yaml.load",
    description:
      "PyYAML before 5.1 constructs arbitrary Python objects during yaml.load by default, enabling remote code execution when untrusted YAML is parsed.",
  },
  {
    pkg: "pillow",
    fixVersion: "6.2.2",
    cve: "CVE-2019-19911",
    severity: "MEDIUM",
    title: "Pillow <6.2.2 out-of-bounds read in PCX decoder",
    description:
      "Pillow before 6.2.2 mishandles memory in the PCX image decoder, allowing a crafted image to crash or over-read process memory.",
  },
  {
    pkg: "jinja2",
    fixVersion: "2.10.1",
    cve: "CVE-2019-10906",
    severity: "HIGH",
    title: "Jinja2 <2.10.1 sandbox escape via str.format",
    description:
      "Jinja2 before 2.10.1 mishandles certain format operations, allowing a sandbox escape when rendering untrusted templates.",
  },
  {
    pkg: "urllib3",
    fixVersion: "1.24.2",
    cve: "CVE-2019-11324",
    severity: "MEDIUM",
    title: "urllib3 <1.24.2 TLS certificate verification bypass",
    description:
      "urllib3 before 1.24.2 can skip hostname verification in specific redirect configurations, enabling machine-in-the-middle attacks.",
  },
  {
    pkg: "sqlalchemy",
    fixVersion: "1.3.0",
    cve: "CVE-2019-7164",
    severity: "HIGH",
    title: "SQLAlchemy <1.3.0 SQL injection via multiple-filter bypass",
    description:
      "SQLAlchemy before 1.3.0 allows SQL injection when a crafted value bypasses the intended filter handling in query building.",
  },
]

export function fixVersionFor(cve: string): string | null {
  const adv = ADVISORIES.find((a) => a.cve === cve)
  return adv ? adv.fixVersion : null
}

export function scanPipAudit(files: RepoFile[]): RawFinding[] {
  const out: RawFinding[] = []
  for (const f of files) {
    if (!/(^|\/)(requirements[^/]*\.txt|pyproject\.toml|Pipfile)$/i.test(f.path)) continue
    for (let i = 0; i < f.lines.length; i++) {
      const line = f.lines[i]
      // accept "pkg==x.y.z", "pkg>=x.y.z", "pkg~=x.y.z", "pkg<x.y.z", "pkg<=x.y.z", "pkg>x.y.z".
      // Trailing "# comment" remarks are stripped so pinned lines with annotations still match.
      // Every operator (except `!=`, which asserts nothing) resolves against the
      // bound below: flag when the bound sits under the advisory fix version —
      // conservative and correct for `==`, sound for ranges (the vulnerable
      // range remains reachable). Previously ONLY `==` matched, silently missing
      // `>=`/`~=` pins that the comment promised to accept.
      const clean = line.replace(/\s+#.*$/, "").trim()
      const m = clean.match(/^([A-Za-z0-9_.-]+)\s*(==|>=|~=|>|<|<=)\s*([0-9][0-9A-Za-z.\-]*)\s*$/)
      if (!m) continue
      const [, pkg, , version] = m
      const adv = ADVISORIES.find((a) => a.pkg.toLowerCase() === pkg.toLowerCase())
      if (!adv) continue
      if (cmpVersion(version, adv.fixVersion) >= 0) continue // bound already at/above the fix
      out.push({
        tool: "pip-audit",
        ruleId: "OSV-" + adv.cve,
        category: "vulnerable-dependency",
        severity: adv.severity,
        title: adv.title,
        description: adv.description,
        filePath: f.path,
        line: i + 1,
        evidence: `${i + 1}\t${line}`,
        cve: adv.cve,
        fixHint: `Upgrade to ${adv.pkg}>=${adv.fixVersion} (pin: ${adv.pkg}==${adv.fixVersion}).`,
      })
    }
  }
  return out
}
