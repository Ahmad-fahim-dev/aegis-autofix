// API DTOs shared by the AEGIS console UI
export type Severity = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW"
export type RunStatus =
  | "RESOLVING"
  | "CLONING"
  | "SCANNING"
  | "TRIAGING"
  | "REMEDIATING"
  | "REPORTING"
  | "COMPLETED"
  | "FAILED"

export interface RunSummary {
  id: string
  repoUrl: string
  repoName: string
  repoSource: string
  mode: "REPORT_ONLY" | "AUTO_FIX"
  status: RunStatus
  commitSha: string | null
  filesScanned: number
  locScanned: number
  costUsd: number
  wallClockMs: number | null
  engineMode: string | null
  llmModel: string | null
  failedStage: number | null
  startedAt: string
  finishedAt: string | null
  counts: { findings: number; escalations: number; events: number }
}

export interface AttemptDTO {
  id: string
  attemptNo: number
  strategy: string
  model: string
  result: string
  failureContext: string | null
  verified: boolean
  costUsd: number
  durationMs: number
  patch: { edits?: { filePath: string; oldCode: string; newCode: string }[]; rationale?: string; riskNotes?: string } | null
}

export interface FindingDTO {
  id: string
  tool: string
  tools: string[]
  ruleId: string
  category: string
  title: string
  description: string
  filePath: string
  line: number
  endLine: number | null
  evidence: string
  severity: Severity
  severityInitial: Severity
  confidence: number | null
  reasoning: string | null
  fixHint: string | null
  suppressed: boolean
  cve: string | null
  status: string
  attempts: AttemptDTO[]
  escalation: { reason: string; status: string; note: string | null } | null
}

export interface EventDTO {
  seq: number
  type: string
  stage: string | null
  level: "info" | "success" | "warn" | "error"
  message: string | null
  payload: Record<string, unknown> | null
  ts: string
}

export interface LlmCallDTO {
  id: string
  stage: string
  provider: string
  model: string
  promptTokens: number
  completionTokens: number
  latencyMs: number
  ok: boolean
  degraded: boolean
  error: string | null
}

export interface RunDetail {
  // NOTE: the detail endpoint does not aggregate `counts` — use findings/events arrays directly
  run: Omit<RunSummary, "counts"> & { hasReport: boolean; hasPr: boolean; error: string | null; failedStage: number | null }
  findings: FindingDTO[]
  escalations: {
    id: string
    reason: string
    status: string
    note: string | null
    createdAt: string
    resolvedAt: string | null
    findingId: string
    findingTitle: string
    findingSeverity: string
    filePath: string
  }[]
  events: EventDTO[]
  llmCalls: LlmCallDTO[]
}

export interface EscalationDTO {
  id: string
  reason: string
  status: string
  note: string | null
  createdAt: string
  resolvedAt: string | null
  runId: string
  repoName: string
  runMode: string
  finding: {
    id: string
    title: string
    description: string
    severity: Severity
    filePath: string
    line: number
    evidence: string
    status: string
    tool: string
    tools: string[]
    ruleId: string
    reasoning: string | null
    confidence: number | null
    fixHint: string | null
    attempts: {
      attemptNo: number
      result: string
      strategy: string
      failureContext: string | null
      verified: boolean
      patch: { edits?: { filePath: string; oldCode: string; newCode: string }[]; rationale?: string } | null
    }[]
  } | null
}

export interface StatsDTO {
  kpis: {
    autoFixRate: number
    autoFixTarget: number
    autoFixStretch: number
    suppressionRate: number
    suppressionTarget: number
    regressionRate: number
    regressionTarget: number
    avgTimeToReportMs: number
    timeTargetMs: number
    costPerFinding: number
    totalCostUsd: number
    reposUnderScan: number
    reposTarget: number
  }
  totals: {
    runs: number
    completed: number
    active: number
    findings: number
    unsuppressed: number
    verified: number
    suppressed: number
    escalated: number
    escalatedOpen: number
    attempts: number
    failedAttempts: number
    llmCalls: number
    degradedCalls: number
    avgLlmLatencyMs: number
    promptTokens: number
    completionTokens: number
  }
  bySeverity: Record<string, number>
  byTool: { tool: string; count: number }[]
  byCategory: { category: string; count: number }[]
  queue: { depth: number; avgAgeHours: number }
  perRun: {
    id: string
    repoName: string
    mode: string
    status: string
    startedAt: string
    durationMs: number
    costUsd: number
    findings: number
    verified: number
    escalated: number
    suppressed: number
  }[]
}

export interface SettingsDTO {
  groqApiKeySet: boolean
  groqApiKeyMasked: string
  groqModel: string
  models: string[]
  budgets: { maxAttemptsPerFinding: number; costCeilingUsd: number; wallClockCeilingMin: number }
  defaults: { budgets: { maxAttemptsPerFinding: number; costCeilingUsd: number; wallClockCeilingMin: number }; protectedPaths: string[] }
  protectedPaths: string[]
  source: string
}

export interface SocketEvent {
  id?: string
  runId?: string
  seq: number
  type: string
  stage: string | null
  level: "info" | "success" | "warn" | "error"
  message: string | null
  payload?: Record<string, unknown> | null
  ts: string
}
