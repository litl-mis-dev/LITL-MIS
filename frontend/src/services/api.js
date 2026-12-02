import axios from 'axios'
import { QueryClient } from '@tanstack/query-core'

// Uses VITE_API_URL when set (production/deployment build), otherwise falls
// back to localhost for local development. Never hardcode a machine-specific
// URL here — every client (including other users' devices) loads this same
// bundle, so a hardcoded localhost only ever works on the developer's PC.
const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api'

const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true
})

let _viewAsRole = null

export function setViewAsRole(role) { _viewAsRole = role }
export function clearViewAsRole()   { _viewAsRole = null }

api.interceptors.request.use((config) => {
  if (_viewAsRole) {
    config.headers['X-View-As'] = _viewAsRole
  }
  return config
})

export default api

// ── Read cache ────────────────────────────────────────────────────────────────
// Data a page loaded is kept for a short while, so going back to a tab shows
// it at once instead of asking the server again. Saved data is never reused
// once it may be out of date: any change saved through this app (any request
// other than GET) and any live update from the server (socket.js — e.g.
// another officer's change) marks everything stale, so the next read goes to
// the server. Kept in memory only, and cleared whenever the signed-in account
// changes (context/AuthContext.jsx). Only the reads in services/ that use
// cachedGet are cached; sign-in, permissions, Activity Logs, the hash chain,
// notifications and file downloads always go to the server.
const CACHE_FRESH_MS = 2 * 60 * 1000

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: CACHE_FRESH_MS, gcTime: 10 * 60 * 1000, retry: false },
  },
})

// Counts "everything is stale" events, so a read that was already on its way
// when one happened isn't kept as fresh (it may predate the change).
let cacheGeneration = 0

export function markCacheStale() {
  cacheGeneration += 1
  queryClient.invalidateQueries()
}

export function clearCache() {
  cacheGeneration += 1
  queryClient.clear()
}

// Same as api.get(url, config), resolving to { data }, but served from the
// cache while it is fresh. Each caller gets its own copy, so a page that
// changes the data it received can't change what another page sees.
export function cachedGet(url, config = {}) {
  const queryKey = ['GET', url, config.params ?? null, _viewAsRole]
  const startedAt = cacheGeneration
  return queryClient
    .fetchQuery({ queryKey, queryFn: () => api.get(url, config).then((res) => res.data) })
    .then((data) => {
      if (cacheGeneration !== startedAt) queryClient.invalidateQueries({ queryKey, exact: true })
      return { data: structuredClone(data) }
    })
}

// A saved change (or a failed attempt that may have changed something) makes
// every saved read stale.
api.interceptors.response.use(
  (res) => {
    if (res.config?.method && res.config.method !== 'get') markCacheStale()
    return res
  },
  (err) => {
    if (err.config?.method && err.config.method !== 'get') markCacheStale()
    return Promise.reject(err)
  }
)