"use client"

// API client + TanStack Query hooks for the AEGIS console
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { EscalationDTO, RunDetail, RunSummary, SettingsDTO, StatsDTO } from "./types"

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url)
  if (!res.ok) {
    const text = await res.text().catch(() => "")
    throw new Error(`${res.status}: ${text.slice(0, 200)}`)
  }
  return (await res.json()) as T
}

export function useRuns() {
  return useQuery<RunSummary[]>({
    queryKey: ["runs"],
    queryFn: async () => (await getJson<{ runs: RunSummary[] }>("/api/runs")).runs,
    refetchInterval: 5000,
  })
}

export function useRunDetail(runId: string | null) {
  return useQuery<RunDetail | null>({
    queryKey: ["run", runId],
    queryFn: async () => {
      if (!runId) return null
      try {
        return await getJson<RunDetail>(`/api/runs/${runId}`)
      } catch {
        return null
      }
    },
    enabled: Boolean(runId),
    refetchInterval: (q) => {
      const data = q.state.data as RunDetail | undefined
      if (!data) return 1500
      const active = !["COMPLETED", "FAILED"].includes(data.run.status)
      return active ? 1200 : false
    },
  })
}

export function useStartRun() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: { repoUrl: string; mode: "REPORT_ONLY" | "AUTO_FIX" }) => {
      const res = await fetch("/api/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      })
      if (!res.ok) {
        const body = await res.text().catch(() => "")
        throw new Error(`${res.status}: ${body.slice(0, 200)}`)
      }
      return (await res.json()) as { run: { id: string } }
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["runs"] })
      void qc.invalidateQueries({ queryKey: ["stats"] })
      void qc.invalidateQueries({ queryKey: ["escalations"] })
    },
  })
}

export function useStats() {
  return useQuery<StatsDTO>({
    queryKey: ["stats"],
    queryFn: () => getJson<StatsDTO>("/api/stats"),
    refetchInterval: 8000,
  })
}

export function useEscalations() {
  return useQuery<{ escalations: EscalationDTO[]; queueDepth: number; oldestOpen: string | null }>({
    queryKey: ["escalations"],
    queryFn: () => getJson<{ escalations: EscalationDTO[]; queueDepth: number; oldestOpen: string | null }>("/api/escalations"),
    refetchInterval: 8000,
  })
}

export function useResolveEscalation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: { id: string; action: "APPROVE" | "REJECT"; note?: string }) => {
      const res = await fetch(`/api/escalations/${input.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: input.action, note: input.note }),
      })
      if (!res.ok) throw new Error(await readApiError(res))
      return res.json()
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["escalations"] })
      void qc.invalidateQueries({ queryKey: ["stats"] })
    },
  })
}

export function useSettings() {
  return useQuery<SettingsDTO>({
    queryKey: ["settings"],
    queryFn: () => getJson<SettingsDTO>("/api/settings"),
  })
}

export function useSaveSettings() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: {
      groqApiKey?: string
      groqModel?: string
      budgets?: { maxAttemptsPerFinding: number; costCeilingUsd: number; wallClockCeilingMin: number }
      protectedPaths?: string[]
    }) => {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      if (!res.ok) throw new Error(await readApiError(res))
      return res.json()
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["settings"] }),
  })
}

/** Human-readable message from a failed API response (JSON `error` field, else raw text). */
async function readApiError(res: Response): Promise<string> {
  const text = await res.text().catch(() => "")
  try {
    const parsed = JSON.parse(text) as { error?: string }
    if (parsed.error) return parsed.error
  } catch {
    /* not JSON */
  }
  return text.slice(0, 200) || `${res.status} ${res.statusText}`
}

export async function testGroq(apiKey: string, model: string): Promise<{ ok: boolean; message: string }> {
  const res = await fetch("/api/settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ apiKey, model }),
  })
  return res.json()
}

export async function fetchReport(runId: string, format: "md" | "html"): Promise<string> {
  const res = await fetch(`/api/runs/${runId}/report?format=${format}`)
  if (!res.ok) throw new Error("report not ready")
  return res.text()
}

export async function fetchPrPayload(runId: string): Promise<{ title: string; body: string } | null> {
  try {
    const res = await fetch(`/api/runs/${runId}/report?format=pr`)
    if (!res.ok) return null
    return (await res.json()).pr
  } catch {
    return null
  }
}

export function printReportHtml(html: string) {
  const frame = document.createElement("iframe")
  frame.style.position = "fixed"
  frame.style.right = "0"
  frame.style.bottom = "0"
  frame.style.width = "0"
  frame.style.height = "0"
  frame.style.border = "0"
  frame.srcdoc = html
  frame.onload = () => {
    try {
      frame.contentWindow?.focus()
      frame.contentWindow?.print()
    } finally {
      setTimeout(() => frame.remove(), 60000)
    }
  }
  document.body.appendChild(frame)
}
