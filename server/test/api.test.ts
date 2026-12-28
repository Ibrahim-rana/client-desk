import { createHmac } from 'node:crypto'
import mongoose from 'mongoose'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { DocRequest } from '../src/models.js'
import { runReminders } from '../src/reminders.js'
import { PDF, config, connect, fakeServer, inDays, reset, signIn } from './helpers.js'

const c = config()
let people: Awaited<ReturnType<typeof reset>>
let sana: Awaited<ReturnType<typeof signIn>>, marlow: typeof sana, birch: typeof sana
beforeAll(connect)
afterAll(() => mongoose.disconnect())
beforeEach(async () => {
  people = await reset()
  ;[sana, marlow, birch] = await Promise.all(['sana', 'marlow', 'birch'].map((n) => signIn(c, `${n}@example.com`))) as [typeof sana, typeof sana, typeof sana]
})
async function make(items = ['Bank statements', 'Payroll summary'], due = 5) {
  const { body } = await sana.post('/api/requests').send({ client: String(people.marlow._id), title: '2026 tax return', dueOn: inDays(due), items }).expect(201)
  const { body: r } = await sana.get(`/api/requests/${body.id}`).expect(200)
  return { id: body.id as string, items: r.items.map((i: { id: string }) => i.id) as string[] }
}
const upload = (who: typeof sana, id: string, item: string, file = PDF, name = 'scan.pdf') => who.post(`/api/requests/${id}/items/${item}/file`).attach('file', file, name)

describe('signing in', () => {
  it('gives the same answer for a wrong password and an unknown email', async () => {
    const app = createApp(c)
    const a = await request(app).post('/api/auth/login').send({ email: 'sana@example.com', password: 'wrong' }).expect(401)
    const b = await request(app).post('/api/auth/login').send({ email: 'nobody@example.com', password: 'wrong' }).expect(401)
    expect(a.body).toEqual(b.body)
  })
  it('keeps the session in a cookie that page scripts cannot read', async () => {
    const r = await request(createApp(c)).post('/api/auth/login').send({ email: 'sana@example.com', password: 'correct-password' })
    expect(r.headers['set-cookie']![0]).toMatch(/HttpOnly.*SameSite=Strict/)
    expect(JSON.stringify(r.body)).not.toContain('passwordHash')
  })
  it('refuses a missing or forged session', async () => {
    await request(createApp(c)).get('/api/requests').expect(401)
    await request(createApp(c)).get('/api/requests').set('Cookie', 'session=eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0.').expect(401)
  })
  it('blocks repeated guesses', async () => {
    const app = createApp(c), tryOnce = () => request(app).post('/api/auth/login').send({ email: 'sana@example.com', password: 'wrong' })
    for (let i = 0; i < 20; i++) await tryOnce().expect(401)
    await tryOnce().expect(429)
  })
})

describe('who can see and do what', () => {
  it("hides one client's requests and files from another", async () => {
    const { id, items } = await make()
    await upload(marlow, id, items[0]!).expect(204)
    await birch.get(`/api/requests/${id}`).expect(404)
    await birch.get(`/api/requests/${id}/items/${items[0]}/file`).expect(404)
    await upload(birch, id, items[0]!).expect(404)
    expect((await birch.get('/api/requests')).body.total).toBe(0)
    expect((await marlow.get('/api/requests')).body.total).toBe(1)
  })
  it('keeps staff actions away from clients', async () => {
    const { id, items } = await make()
    await marlow.get('/api/dashboard').expect(403)
    await marlow.get('/api/clients').expect(403)
    await marlow.post(`/api/requests/${id}/items/${items[0]}/review`).send({ decision: 'approve' }).expect(403)
    await marlow.post(`/api/requests/${id}/reminder`).expect(403)
  })
  it('does not show clients the activity log or an unsent draft', async () => {
    const { id } = await make()
    await sana.post(`/api/requests/${id}/reminder`).expect(204)
    const { body } = await marlow.get(`/api/requests/${id}`)
    expect(body.activity).toEqual([])
    expect(body.reminder ?? null).toBeNull()
  })
  it('refuses database operators in place of values', async () => {
    await request(createApp(c)).post('/api/auth/login').send({ email: { $ne: null }, password: { $ne: null } }).expect(400)
  })
})

describe('documents', () => {
  it('goes from upload to approval and completes the request', async () => {
    const { id, items } = await make()
    for (const i of items) await upload(marlow, id, i).expect(204)
    await sana.post(`/api/requests/${id}/items/${items[0]}/review`).send({ decision: 'approve' }).expect(200, { status: 'open' })
    await sana.post(`/api/requests/${id}/items/${items[1]}/review`).send({ decision: 'approve' }).expect(200, { status: 'complete' })
    await upload(marlow, id, items[0]!).expect(409)
  })
  it('lets staff send a document back with a reason, and the client replace it', async () => {
    const { id, items } = await make(['Bank statements'])
    await upload(marlow, id, items[0]!).expect(204)
    await sana.post(`/api/requests/${id}/items/${items[0]}/review`).send({ decision: 'return', note: '' }).expect(400)
    await sana.post(`/api/requests/${id}/items/${items[0]}/review`).send({ decision: 'return', note: 'Page 2 is missing' }).expect(200)
    expect((await marlow.get(`/api/requests/${id}`)).body.items[0]).toMatchObject({ status: 'returned', note: 'Page 2 is missing' })
    await upload(marlow, id, items[0]!).expect(204)
    expect((await marlow.get(`/api/requests/${id}`)).body.items[0]).toMatchObject({ status: 'received', note: '' })
  })
  it('checks what a file really is, not what it is called', async () => {
    const { id, items } = await make()
    await upload(marlow, id, items[0]!, Buffer.from('<script>alert(1)</script>'), 'statement.pdf').expect(400)
    await upload(marlow, id, items[0]!, Buffer.alloc(5 * 1024 * 1024 + 1), 'big.pdf').expect(400)
  })
  it('gives the same file back as a download', async () => {
    const { id, items } = await make()
    await upload(marlow, id, items[0]!, PDF, '../../statement.pdf').expect(204)
    const r = await sana.get(`/api/requests/${id}/items/${items[0]}/file`).expect(200)
    expect(r.headers['content-disposition']).toMatch(/^attachment; filename="?statement\.pdf"?$/)
    expect(r.headers['x-content-type-options']).toBe('nosniff')
    expect(Buffer.from(r.body).equals(PDF)).toBe(true)
  })
})

describe('requests and the dashboard', () => {
  it('checks the form', async () => {
    const base = { client: String(people.marlow._id), title: 'Tax return', dueOn: inDays(3), items: ['A list'] }
    await sana.post('/api/requests').send({ ...base, dueOn: inDays(-1) }).expect(400)
    await sana.post('/api/requests').send({ ...base, items: ['Same', 'same'] }).expect(400)
    await sana.post('/api/requests').send({ ...base, client: String(people.staff._id) }).expect(400)
  })
  it('counts what needs attention', async () => {
    const a = await make(), late = await make()
    await DocRequest.updateOne({ _id: late.id }, { dueOn: new Date(inDays(-3)) })
    await upload(marlow, a.id, a.items[0]!).expect(204)
    expect((await sana.get('/api/dashboard').expect(200)).body).toMatchObject({ overdue: 1, dueSoon: 1, waiting: 1, reminders: 0, documents: { missing: 3, received: 1 } })
    expect((await sana.get('/api/requests?view=overdue')).body.rows.map((r: { id: string }) => r.id)).toEqual([late.id])
    expect((await sana.get('/api/requests?view=soon')).body.rows.map((r: { id: string }) => r.id)).toEqual([a.id])
  })
  it('splits long lists into pages', async () => {
    for (let i = 0; i < 12; i++) await make(['A list'], i + 1)
    const one = (await sana.get('/api/requests')).body, two = (await sana.get('/api/requests?page=2')).body
    expect([one.rows.length, two.rows.length, one.pages, one.total]).toEqual([10, 2, 2, 12])
  })
})

describe('reminders', () => {
  it('drafts one per request that is due, and does not repeat it the same day', async () => {
    const soon = await make(['Bank statements'], 1)
    await make(['Bank statements'], 20)
    expect(await runReminders(c)).toBe(1)
    expect(await runReminders(c)).toBe(0)
    expect((await sana.get(`/api/requests/${soon.id}`)).body.reminder).toMatchObject({ state: 'draft', source: 'template' })
  })
  it('drafts only once when two servers run at the same moment', async () => {
    for (let i = 0; i < 4; i++) await make(['Bank statements'], 1)
    const made = await Promise.all([runReminders(c), runReminders(c)])
    expect(made[0]! + made[1]!).toBe(4)
  })
  it('does not chase a client who has sent everything', async () => {
    const { id, items } = await make(['Bank statements'], 1)
    await upload(marlow, id, items[0]!).expect(204)
    expect(await runReminders(c)).toBe(0)
    await sana.post(`/api/requests/${id}/reminder`).expect(409)
  })
  it('throws away a draft when the client uploads something', async () => {
    const { id, items } = await make()
    await sana.post(`/api/requests/${id}/reminder`).expect(204)
    await upload(marlow, id, items[0]!).expect(204)
    await sana.post(`/api/requests/${id}/reminder/send`).send({ subject: 'Documents', body: 'Please send them.' }).expect(409)
  })
  it('sends an approved reminder once, signed, even if two people press Send', async () => {
    const hook = await fakeServer([{ status: 200, body: {} }]), secret = 'a-long-webhook-secret'
    const s = await signIn(config({ WEBHOOK_URL: hook.url, WEBHOOK_SECRET: secret }), 'sana@example.com')
    const { id } = await make()
    await s.post(`/api/requests/${id}/reminder`).expect(204)
    const send = () => s.post(`/api/requests/${id}/reminder/send`).send({ subject: 'Documents needed', body: 'Please upload your bank statements.' })
    const codes = (await Promise.all([send(), send()])).map((r) => r.status).sort()
    hook.close()
    expect(codes).toEqual([204, 409])
    expect(hook.seen).toHaveLength(1)
    expect(hook.seen[0]!.headers['x-signature']).toBe(createHmac('sha256', secret).update(hook.seen[0]!.body).digest('hex'))
    expect(JSON.parse(hook.seen[0]!.body)).toMatchObject({ to: 'marlow@example.com' })
  })
  it('keeps the draft when sending fails, so it can be tried again', async () => {
    const hook = await fakeServer([{ status: 500, body: {} }, { status: 200, body: {} }])
    const s = await signIn(config({ WEBHOOK_URL: hook.url, WEBHOOK_SECRET: 'a-long-webhook-secret' }), 'sana@example.com')
    const { id } = await make(), text = { subject: 'Documents needed', body: 'Please upload your bank statements.' }
    await s.post(`/api/requests/${id}/reminder`).expect(204)
    await s.post(`/api/requests/${id}/reminder/send`).send(text).expect(502)
    await s.post(`/api/requests/${id}/reminder/send`).send(text).expect(204)
    hook.close()
  })
})
