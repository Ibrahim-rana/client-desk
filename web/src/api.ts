import { useCallback, useEffect, useRef, useState } from 'react'

export interface Me { id: string; name: string; role: 'staff' | 'client' }
export type ItemStatus = 'missing' | 'received' | 'returned' | 'approved'
export interface Item { id: string; name: string; status: ItemStatus; note: string; file: { name: string; size: number } | null }
export interface Row { id: string; title: string; client?: string; dueOn: string; status: 'open' | 'complete'; total: number; approved: number; received: number }
export interface Page { total: number; pages: number; rows: Row[] }
export interface Detail {
  id: string; title: string; client?: string; dueOn: string; status: 'open' | 'complete'; items: Item[]
  activity: { _id: string; actor: string; action: string; at: string }[]
  reminder?: { subject: string; body: string; source: 'model' | 'template'; state: 'draft' | 'sent'; at: string } | null
}
export interface Counts { overdue: number; dueSoon: number; waiting: number; reminders: number; documents: Partial<Record<ItemStatus, number>> }
export interface Client { _id: string; name: string; email: string }

export class ApiError extends Error { constructor(public status: number, message: string) { super(message) } }

export async function api<T = void>(path: string, body?: object | FormData): Promise<T> {
  const form = body instanceof FormData
  const res = await fetch(`/api${path}`, body
    ? { method: 'POST', body: form ? body : JSON.stringify(body), headers: form ? {} : { 'content-type': 'application/json' } }
    : {}).catch(() => { throw new ApiError(0, 'The server cannot be reached. Check your connection and try again.') })
  if (res.status === 204) return undefined as T
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'Something went wrong. Try again.')
  return data
}

/** Loads a path and reloads on demand. An answer to an older question never replaces a newer one. */
export function useLoad<T>(path: string | null) {
  const [state, set] = useState<{ data?: T; error?: string }>({}), latest = useRef(0)
  const reload = useCallback(async () => {
    if (!path) return
    const mine = ++latest.current
    try { const data = await api<T>(path); if (mine === latest.current) set({ data }) }
    catch (e) {
      if ((e as ApiError).status === 401) return void window.dispatchEvent(new Event('signed-out'))
      if (mine === latest.current) set((s) => ({ ...s, error: (e as Error).message }))
    }
  }, [path])
  useEffect(() => { set({}); void reload(); return () => { latest.current++ } }, [reload])
  return { ...state, reload }
}

/** Runs one action at a time and keeps its error next to the button that caused it. */
export function useAction() {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true); setError('')
    try { await work(); return true } catch (e) { setError((e as Error).message); return false } finally { setBusy(false) }
  }
  return { busy, error, run }
}
export const date = (s: string) => new Date(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
export const isLate = (r: { dueOn: string; status: string }) => r.status === 'open' && r.dueOn.slice(0, 10) < new Date().toISOString().slice(0, 10)
