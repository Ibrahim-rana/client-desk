import { useState } from 'react'
import { useParams } from 'react-router'
import { api, date, isLate, useAction, useLoad, type Detail, type Item, type ItemStatus } from './api'
import { Problem } from './main'

const LABEL: Record<ItemStatus, [string, string]> = { missing: ['Not sent', 'text-muted'], received: ['Waiting for review', 'text-brand'], returned: ['Sent back', 'text-wait'], approved: ['Approved', 'text-done'] }

function Document({ item, url, staff, open, onChange }: { item: Item; url: string; staff: boolean; open: boolean; onChange: () => Promise<void> }) {
  const { busy, error, run } = useAction(), [note, setNote] = useState<string | null>(null)
  const act = (path: string, body: object | FormData) => run(async () => { await api(`${url}/${path}`, body); setNote(null); await onChange() })
  const send = (f?: File) => { if (f) { const d = new FormData(); d.append('file', f); void act('file', d) } }
  return (
    <li className="border-b border-line py-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="mr-auto">
          <b className="font-semibold">{item.name}</b> <span className={`ml-2 text-sm font-medium ${LABEL[item.status][1]}`}>{LABEL[item.status][0]}</span>
          {item.note && <p className="text-sm text-wait">{item.note}</p>}
          {item.file && <a className="block text-sm text-brand underline" href={`/api${url}/file`}>{item.file.name} ({Math.max(1, Math.round(item.file.size / 1024))} KB)</a>}
        </div>
        {!staff && open && item.status !== 'approved' && (
          <label className={`${item.status === 'received' ? 'btn-quiet' : 'btn'} has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand ${busy ? 'opacity-50' : ''}`}>
            {busy ? 'Uploading' : item.file ? 'Replace file' : 'Upload file'}
            <input type="file" aria-label={`Upload ${item.name}`} accept=".pdf,.png,.jpg,.jpeg" className="sr-only" disabled={busy} onChange={(e) => { send(e.target.files?.[0]); e.target.value = '' }} />
          </label>
        )}
        {staff && item.status === 'received' && note === null && <>
          <button className="btn-quiet" disabled={busy} onClick={() => setNote('')}>Send back</button>
          <button className="btn" disabled={busy} onClick={() => void act('review', { decision: 'approve' })}>Approve</button>
        </>}
      </div>
      {note !== null && (
        <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void act('review', { decision: 'return', note }) }}>
          <label className="grow text-sm font-semibold">What is wrong with it?<input autoFocus required minLength={3} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} className="field" /></label>
          <button type="button" className="btn-quiet py-2" onClick={() => setNote(null)}>Cancel</button><button className="btn" disabled={busy}>Send back</button>
        </form>
      )}
      <Problem>{error}</Problem>
    </li>
  )
}

function Reminder({ r, onChange }: { r: Detail; onChange: () => Promise<void> }) {
  const { busy, error, run } = useAction(), m = r.reminder, draft = m?.state === 'draft'
  const [subject, setSubject] = useState(m?.subject ?? ''), [body, setBody] = useState(m?.body ?? '')
  const write = () => run(async () => { await api(`/requests/${r.id}/reminder`, {}); await onChange() })
  return (
    <section className="mt-10">
      <h2 className="text-lg font-bold">Reminder</h2>
      {!draft && <>
        <p className="mt-1 text-muted">{m ? `Last sent ${date(m.at)}.` : 'No reminder yet. One is drafted two days before the due date.'}</p>
        <button className="btn-quiet mt-3" disabled={busy} onClick={() => void write()}>{busy ? 'Writing' : 'Write a reminder'}</button>
      </>}
      {draft && (
        <form className="mt-3 space-y-3 rounded-md bg-wash p-4" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api(`/requests/${r.id}/reminder/send`, { subject, body }); await onChange() }) }}>
          <p className="text-sm text-muted">{m.source === 'model' ? 'Written by AI.' : 'Written from the standard template.'} Nothing goes out until you send it.</p>
          <label className="block text-sm font-semibold">Subject<input className="field" required minLength={3} maxLength={150} value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
          <label className="block text-sm font-semibold">Message<textarea className="field" rows={9} required minLength={10} maxLength={1500} value={body} onChange={(e) => setBody(e.target.value)} /></label>
          <div className="flex gap-2"><button className="btn" disabled={busy}>Send reminder</button><button type="button" className="btn-quiet" disabled={busy} onClick={() => void write()}>Write it again</button></div>
        </form>
      )}
      <Problem>{error}</Problem>
    </section>
  )
}

export function RequestPage({ staff }: { staff: boolean }) {
  const { id } = useParams(), { data: r, error, reload } = useLoad<Detail>(`/requests/${id}`)
  if (!r) return <Problem>{error}</Problem>
  const open = r.status === 'open', left = r.items.some((i) => i.status === 'missing' || i.status === 'returned')
  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="text-2xl font-bold tracking-tight">{r.title}</h1>
      <p className={isLate(r) ? 'font-semibold text-late' : 'text-muted'}>{staff && `${r.client}. `}{open ? `${isLate(r) ? 'Was due' : 'Due'} ${date(r.dueOn)}` : 'Everything is approved'}</p>
      <Problem>{error}</Problem>
      {!staff && r.reminder && open && <div className="mt-5 rounded-md bg-wash p-4"><b className="font-semibold">{r.reminder.subject}</b><p className="mt-1 whitespace-pre-line">{r.reminder.body}</p></div>}
      <ul className="mt-6 border-t border-line">{r.items.map((i) => <Document key={i.id} item={i} url={`/requests/${r.id}/items/${i.id}`} staff={staff} open={open} onChange={reload} />)}</ul>
      {!staff && open && <p className="mt-3 text-sm text-muted">PDF, PNG or JPG, up to 5 MB each.</p>}
      {staff && open && left && <Reminder key={r.reminder?.at ?? 'none'} r={r} onChange={reload} />}
      {staff && r.activity.length > 0 && (
        <section className="mt-10"><h2 className="text-lg font-bold">Activity</h2>
          <ol className="mt-2 text-sm">{r.activity.map((a) => <li key={a._id} className="grid gap-x-4 border-b border-line py-2 sm:grid-cols-[9.5rem_1fr]"><time className="text-muted tabular-nums">{new Date(a.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</time><span><b className="font-semibold">{a.actor}.</b> {a.action}</span></li>)}</ol>
        </section>
      )}
    </div>
  )
}
