import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { api, useAction, useLoad, type Client } from './api'
import { Problem } from './main'

export function NewRequest() {
  const clients = useLoad<Client[]>('/clients'), { busy, error, run } = useAction(), go = useNavigate(), [items, setItems] = useState('')
  const list = items.split('\n').map((s) => s.trim()).filter(Boolean)
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    void run(async () => { const r = await api<{ id: string }>('/requests', { client: f.get('client'), title: f.get('title'), dueOn: f.get('dueOn'), items: list }); await go(`/requests/${r.id}`) })
  }
  return (
    <form onSubmit={submit} className="mx-auto max-w-xl space-y-4">
      <h1 className="text-2xl font-bold tracking-tight">New request</h1>
      <label className="block text-sm font-semibold">Client<select name="client" required defaultValue="" className="field"><option value="" disabled>Choose a client</option>{clients.data?.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}</select></label>
      <label className="block text-sm font-semibold">What is it for?<input name="title" required minLength={3} maxLength={120} placeholder="2026 tax return" className="field" /></label>
      <label className="block text-sm font-semibold">Due date<input name="dueOn" type="date" required min={new Date().toISOString().slice(0, 10)} className="field" /></label>
      <label className="block text-sm font-semibold">Documents, one per line<textarea rows={5} required value={items} onChange={(e) => setItems(e.target.value)} placeholder={'Bank statements\nPayroll summary'} className="field" /></label>
      <button className="btn" disabled={busy || !list.length}>{list.length > 1 ? `Ask for ${list.length} documents` : 'Ask for this document'}</button>
      <Problem>{error || clients.error}</Problem>
    </form>
  )
}

export function Clients() {
  const { data, error: loadError, reload } = useLoad<Client[]>('/clients'), { busy, error, run } = useAction()
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = e.currentTarget
    void run(async () => { await api('/clients', Object.fromEntries(new FormData(form))); form.reset(); await reload() })
  }
  return (
    <div className="grid gap-10 md:grid-cols-[1fr_20rem]">
      <section><h1 className="text-2xl font-bold tracking-tight">Clients</h1>
        <Problem>{loadError}</Problem>
        <ul className="mt-4 border-t border-line">{data?.map((c) => <li key={c._id} className="flex flex-wrap justify-between gap-x-4 border-b border-line py-3"><b className="font-semibold">{c.name}</b><span className="text-muted">{c.email}</span></li>)}</ul>
        {data?.length === 0 && <p className="mt-4 text-muted">No clients yet. Add the first one.</p>}
      </section>
      <form onSubmit={submit} className="space-y-4"><h2 className="text-lg font-bold">Add a client</h2>
        <label className="block text-sm font-semibold">Name<input name="name" required minLength={2} maxLength={100} className="field" /></label>
        <label className="block text-sm font-semibold">Email<input name="email" type="email" required className="field" /></label>
        <label className="block text-sm font-semibold">First password<input name="password" type="password" autoComplete="new-password" required minLength={10} maxLength={72} className="field" /></label>
        <button className="btn" disabled={busy}>Add client</button><Problem>{error}</Problem>
      </form>
    </div>
  )
}
