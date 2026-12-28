import { createHmac } from 'node:crypto'
import type { Config } from './config.js'
import { DocRequest, User, log, outstanding, type RequestDoc } from './models.js'
import { draftReminder, type Draft, type Facts } from './draft.js'

const DAY = 86_400_000
/** First reminder two days before the due date, then every three days until everything is in. */
export const firstReminder = (dueOn: Date) => new Date(dueOn.getTime() - 2 * DAY)
export const showDate = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

export async function factsFor(r: RequestDoc, now = new Date()): Promise<Facts> {
  const client = await User.findById(r.client)
  return {
    client: client?.name ?? 'client', title: r.title, dueOn: showDate(r.dueOn), overdue: r.dueOn.getTime() + DAY <= now.getTime(),
    items: outstanding(r).map((i) => ({ name: i.name, note: i.status === 'returned' ? i.note : '' })),
  }
}

export async function prepareReminder(r: RequestDoc, c: Config, actor: string, now = new Date()): Promise<Draft> {
  const d = await draftReminder(await factsFor(r, now), c)
  // A draft takes seconds to write. Save it only if nothing about the request changed meanwhile.
  const saved = await DocRequest.updateOne({ _id: r._id, status: 'open', __v: r.__v },
    { $set: { reminder: { subject: d.subject, body: d.body, source: d.source, state: 'draft', at: now } }, $inc: { __v: 1 } })
  if (!saved.modifiedCount) throw Object.assign(new Error('This request changed while the reminder was being written. Try again.'), { status: 409 })
  await log(r._id, actor, `Reminder drafted (${d.source}, ${d.attempts} ${d.attempts === 1 ? 'call' : 'calls'}, ${d.ms} ms, ${d.tokens} tokens)${d.problems.length ? `: ${d.problems.join('; ')}` : ''}`)
  return d
}

/** Finds requests that need chasing and drafts a reminder for each. Drafts wait for a person; nothing is sent here. */
export async function runReminders(c: Config, now = new Date()): Promise<number> {
  let made = 0
  for (;;) {
    // Moving nextReminderAt forward in the same step means two servers can never pick up the same request.
    const r = await DocRequest.findOneAndUpdate({ status: 'open', nextReminderAt: { $lte: now } },
      { $set: { nextReminderAt: new Date(now.getTime() + 3 * DAY) }, $inc: { __v: 1 } }, { new: true, sort: { nextReminderAt: 1 } })
    if (!r) return made
    if (!outstanding(r).length) continue // everything is in and waiting for staff
    try { await prepareReminder(r, c, 'Automation', now); made++ } catch (e) { console.error('reminder failed', String(r._id), (e as Error).message) }
  }
}

/** Hands an approved reminder to the firm's own email or WhatsApp system, signed so the receiver can trust it. */
export async function deliver(c: Config, payload: object): Promise<void> {
  if (!c.WEBHOOK_URL) return
  const body = JSON.stringify(payload)
  const res = await fetch(c.WEBHOOK_URL, {
    method: 'POST', body, signal: AbortSignal.timeout(10_000),
    headers: { 'content-type': 'application/json', 'x-signature': createHmac('sha256', c.WEBHOOK_SECRET).update(body).digest('hex') },
  })
  if (!res.ok) throw new Error(`the webhook answered ${res.status}`)
}
