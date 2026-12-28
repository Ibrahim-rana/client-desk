import { Link, useSearchParams } from 'react-router'
import { date, isLate, useLoad, type Counts, type ItemStatus, type Page } from './api'
import { Problem } from './main'

const PARTS: [ItemStatus, string, string][] = [['approved', 'Approved', 'bg-done'], ['received', 'To review', 'bg-brand'], ['returned', 'Sent back', 'bg-wait'], ['missing', 'Not sent', 'bg-line']]

function Overview({ c, view }: { c: Counts; view: string }) {
  const total = PARTS.reduce((n, [k]) => n + (c.documents[k] ?? 0), 0)
  const boxes: [string, string, number, string][] = [['overdue', 'Overdue', c.overdue, 'text-late'], ['review', 'Uploads to review', c.waiting, 'text-brand'], ['reminders', 'Reminders to approve', c.reminders, 'text-wait'], ['soon', 'Due in 7 days', c.dueSoon, '']]
  return (
    <section aria-label="Overview" className="mb-8">
      <div className="grid grid-cols-2 border-l border-t border-line sm:grid-cols-4">
        {boxes.map(([k, label, n, color]) => (
          <Link key={label} to={`/?view=${k}`} className={`border-b border-r border-line p-4 hover:bg-wash ${view === k ? 'bg-wash' : ''}`}>
            <span className={`block text-3xl font-bold tabular-nums ${n ? color : 'text-muted'}`}>{n}</span><span className="text-sm text-muted">{label}</span>
          </Link>
        ))}
      </div>
      {total > 0 && <>
        <div className="mt-5 flex h-2.5 gap-0.5" aria-hidden>{PARTS.map(([k, , bg]) => c.documents[k] ? <span key={k} className={bg} style={{ flexGrow: c.documents[k] }} /> : null)}</div>
        <ul className="mt-2 flex flex-wrap gap-x-5 text-sm text-muted">
          {PARTS.map(([k, label, bg]) => <li key={k} className="flex items-center gap-1.5"><i className={`size-2.5 ${bg}`} />{label} <b className="font-semibold text-ink tabular-nums">{c.documents[k] ?? 0}</b></li>)}
        </ul>
      </>}
    </section>
  )
}

export function Requests({ staff }: { staff: boolean }) {
  const [q, setQ] = useSearchParams(), view = q.get('view') ?? 'open', page = Number(q.get('page')) || 1
  const list = useLoad<Page>(`/requests?view=${view}&page=${page}`), counts = useLoad<Counts>(staff ? '/dashboard' : null)
  const names: Record<string, string> = { open: 'Open requests', soon: 'Due in the next 7 days', overdue: 'Overdue requests', review: 'Uploads to review', reminders: 'Reminders to approve', complete: 'Finished requests' }
  return (
    <>
      {counts.data && <Overview c={counts.data} view={view} />}
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-xl font-bold">{staff ? names[view] ?? names.open : 'What we need from you'}</h1>
        <button className="btn-quiet" onClick={() => setQ(view === 'open' ? { view: 'complete' } : {})}>{view === 'open' ? 'Show finished' : 'Show all open'}</button>
        {staff && <Link to="/new" className="btn">New request</Link>}
      </div>
      <Problem>{list.error ?? counts.error}</Problem>
      {list.data?.rows.length === 0 && <p className="mt-6 text-muted">{staff ? 'Nothing here. Choose another box above, or make a new request.' : 'Nothing to send right now.'}</p>}
      <ul className="mt-4 border-t border-line">
        {list.data?.rows.map((r) => (
          <li key={r.id} className="border-b border-line">
            <Link to={`/requests/${r.id}`} className="grid gap-x-4 gap-y-1 px-1 py-3.5 hover:bg-wash sm:grid-cols-[1fr_auto_9rem] sm:items-center">
              <span><b className="font-semibold">{staff ? r.client : r.title}</b>{staff && <span className="block text-sm text-muted">{r.title}</span>}</span>
              <span className="text-sm text-muted tabular-nums">{r.approved} of {r.total} approved{r.received > 0 && <b className="font-semibold text-brand">, {r.received} to review</b>}</span>
              <span className={`text-sm sm:text-right ${isLate(r) ? 'font-semibold text-late' : 'text-muted'}`}>{isLate(r) ? 'Was due' : 'Due'} {date(r.dueOn)}</span>
            </Link>
          </li>
        ))}
      </ul>
      {list.data && list.data.pages > 1 && (
        <nav aria-label="Pages" className="mt-4 flex items-center gap-3 text-sm">
          <button className="btn-quiet" disabled={page <= 1} onClick={() => setQ({ view, page: String(page - 1) })}>Previous</button>
          Page {page} of {list.data.pages}
          <button className="btn-quiet" disabled={page >= list.data.pages} onClick={() => setQ({ view, page: String(page + 1) })}>Next</button>
        </nav>
      )}
    </>
  )
}
