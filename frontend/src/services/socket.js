import { io } from 'socket.io-client'
import { markCacheStale } from './api'

// Uses VITE_SOCKET_URL when set (production/deployment build), otherwise
// falls back to localhost for local development. Same reasoning as api.js —
// this file ships to every client, so it can never hardcode one machine's
// address.
const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || 'http://localhost:5000'
let socket = null

export function getSocket() {
  if (!socket) {
    socket = io(SOCKET_URL, { withCredentials: true, autoConnect: false })
    // Every live update means something changed on the server, so saved reads
    // are stale (api.js). onAny runs before the pages' own listeners, so a page
    // that reloads on an update gets fresh data. Updates may have been missed
    // while disconnected, so (re)connecting does the same.
    socket.onAny(markCacheStale)
    socket.on('connect', markCacheStale)
  }
  return socket
}

export function connectSocket() {
  const s = getSocket()
  if (!s.connected) s.connect()
  return s
}

export function disconnectSocket() {
  if (socket?.connected) socket.disconnect()
}