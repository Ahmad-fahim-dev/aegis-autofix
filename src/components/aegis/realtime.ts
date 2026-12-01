"use client"

// Realtime bridge — socket.io to the aegis-realtime service (port 3001 via gateway)
import { useEffect, useRef } from "react"
import { io, type Socket } from "socket.io-client"
import type { SocketEvent } from "./types"

export interface RealtimeHandlers {
  onEvent?: (event: SocketEvent) => void
  onActivity?: (activity: { runId: string; type: string; level?: string; message?: string }) => void
  onConnect?: (connected: boolean) => void
}

export function useAegisRealtime(handlers: RealtimeHandlers, runId: string | null) {
  const handlersRef = useRef(handlers)
  const socketRef = useRef<Socket | null>(null)
  const subscribedRef = useRef<string | null>(null)

  useEffect(() => {
    handlersRef.current = handlers
  }, [handlers])

  useEffect(() => {
    // Never use PORT in the URL, always use XTransformPort (routed by the gateway)
    const socket: Socket = io("/?XTransformPort=3001", {
      transports: ["websocket", "polling"],
      forceNew: true,
      reconnection: true,
      reconnectionAttempts: 8,
      reconnectionDelay: 1200,
      timeout: 12000,
    })
    socketRef.current = socket

    socket.on("connect", () => {
      handlersRef.current.onConnect?.(true)
      if (subscribedRef.current) socket.emit("subscribe", subscribedRef.current)
    })
    socket.on("disconnect", () => handlersRef.current.onConnect?.(false))
    socket.on("aegis:event", (event: SocketEvent) => handlersRef.current.onEvent?.(event))
    socket.on("aegis:activity", (activity: { runId: string; type: string; level?: string; message?: string }) =>
      handlersRef.current.onActivity?.(activity),
    )

    return () => {
      socket.disconnect()
      socketRef.current = null
    }
  }, [])

  useEffect(() => {
    const socket = socketRef.current
    if (!socket) return
    if (subscribedRef.current && subscribedRef.current !== runId) {
      socket.emit("unsubscribe", subscribedRef.current)
    }
    if (runId) {
      subscribedRef.current = runId
      socket.emit("subscribe", runId)
    } else {
      subscribedRef.current = null
    }
  }, [runId])

  return socketRef
}
