import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { writeFile, unlink } from 'node:fs/promises'
import path from 'node:path'
import bcrypt from 'bcryptjs'
import cookieParser from 'cookie-parser'
import express, { type NextFunction, type Request, type Response } from 'express'
import rateLimit from 'express-rate-limit'
import helmet from 'helmet'
import jwt from 'jsonwebtoken'
import { isValidObjectId } from 'mongoose'
import multer from 'multer'
import { z, ZodError } from 'zod'
import type { Config } from './config.js'
import { Activity, DocRequest, User, log, outstanding } from './models.js'
import { deliver, firstReminder, prepareReminder } from './reminders.js'

interface Session { id: string; name: string; role: 'staff' | 'client' }
declare global { namespace Express { interface Request { user: Session } } }

class HttpError extends Error { constructor(public status: number, message: string) { super(message) } }
const DAY = 86_400_000
const startOfToday = () => new Date(new Date().toISOString().slice(0, 10))

// The first bytes of the file decide what it is. The name and the type the browser sends can both lie.
const KINDS: [string, string, number[]][] = [
  ['application/pdf', '.pdf', [0x25, 0x50, 0x44, 0x46]],
  ['image/png', '.png', [0x89, 0x50, 0x4e, 0x47]],
  ['image/jpeg', '.jpg', [0xff, 0xd8, 0xff]],
]
const kindOf = (b: Buffer) => KINDS.find(([, , sig]) => sig.every((x, i) => b[i] === x))

export function createApp(c: Config, webDir?: string) {
  mkdirSync(c.UPLOAD_DIR, { recursive: true })
  const app = express()
  app.use(helmet(), express.json({ limit: '50kb' }), cookieParser())
  const api = express.Router()
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } })
  const fakeHash = bcrypt.hashSync(randomUUID(), 10)

  const signedIn = async (req: Request, _res: Response, next: NextFunction) => {
    let id: string
    try { id = (jwt.verify(req.cookies.session ?? '', c.JWT_SECRET, { algorithms: ['HS256'] }) as { sub: string }).sub } catch { throw new HttpError(401, 'Please sign in.') }
    const u = await User.findById(id)
    if (!u) throw new HttpError(401, 'Please sign in.')
    req.user = { id: String(u._id), name: u.name, role: u.role }
    next()
  }
  const staff = (req: Request, _res: Response, next: NextFunction) => { if (req.user.role !== 'staff') throw new HttpError(403, 'Only staff can do this.'); next() }
  const client = (req: Request, _res: Response, next: NextFunction) => { if (req.user.role !== 'client') throw new HttpError(403, 'Only the client can do this.'); next() }

  /** A client asking for someone else's request gets "not found", so they cannot even learn that it exists. */
  const findRequest = async (req: Request) => {
    const id = String(req.params.id)
    const r = isValidObjectId(id) ? await DocRequest.findOne({ _id: id, ...(req.user.role === 'client' ? { client: req.user.id } : {}) }) : null
    if (!r) throw new HttpError(404, 'Request not found.')
    return r
  }
  const findItem = async (req: Request) => {
    const r = await findRequest(req), item = r.items.find((i) => String(i._id) === req.params.itemId)
    if (!item) throw new HttpError(404, 'Document not found.')
    return { r, item }
  }

  api.post('/auth/login', rateLimit({ windowMs: 15 * 60_000, limit: 20, message: { error: 'Too many tries. Wait 15 minutes and try again.' } }), async (req, res) => {
    const { email, password } = z.object({ email: z.string().email(), password: z.string().min(1).max(72) }).parse(req.body)
    const u = await User.findOne({ email: email.toLowerCase() }).select('+passwordHash')
    // Compare against something even when the email is unknown, so the answer takes the same time.
    if (!await bcrypt.compare(password, u?.passwordHash ?? fakeHash) || !u) throw new HttpError(401, 'Wrong email or password.')
    const token = jwt.sign({}, c.JWT_SECRET, { subject: String(u._id), expiresIn: '8h' })
    res.cookie('session', token, { httpOnly: true, sameSite: 'strict', secure: c.COOKIE_SECURE, maxAge: 8 * 3_600_000 })
    res.json({ id: u._id, name: u.name, role: u.role })
  })
  api.post('/auth/logout', (_req, res) => { res.clearCookie('session'); res.sendStatus(204) })
  api.get('/auth/me', signedIn, (req, res) => { res.json(req.user) })

  api.get('/clients', signedIn, staff, async (_req, res) => { res.json(await User.find({ role: 'client' }).select('name email').sort('name').limit(500)) })
  api.post('/clients', signedIn, staff, async (req, res) => {
    const b = z.object({ name: z.string().trim().min(2).max(100), email: z.string().email(), password: z.string().min(10).max(72) }).parse(req.body)
    const u = await User.create({ name: b.name, email: b.email, passwordHash: await bcrypt.hash(b.password, 10), role: 'client' })
    res.status(201).json({ _id: u._id, name: u.name, email: u.email })
  })

  api.get('/dashboard', signedIn, staff, async (_req, res) => {
    const today = startOfToday(), open = { status: 'open' }
    const [overdue, dueSoon, waiting, reminders, byItem] = await Promise.all([
      DocRequest.countDocuments({ ...open, dueOn: { $lt: today } }),
      DocRequest.countDocuments({ ...open, dueOn: { $gte: today, $lte: new Date(today.getTime() + 7 * DAY) } }),
      DocRequest.countDocuments({ ...open, 'items.status': 'received' }),
      DocRequest.countDocuments({ ...open, 'reminder.state': 'draft' }),
      DocRequest.aggregate<{ _id: string; n: number }>([{ $match: open }, { $unwind: '$items' }, { $group: { _id: '$items.status', n: { $sum: 1 } } }]),
    ])
    res.json({ overdue, dueSoon, waiting, reminders, documents: Object.fromEntries(byItem.map((x) => [x._id, x.n])) })
  })

  api.get('/requests', signedIn, async (req, res) => {
    const q = z.object({ view: z.enum(['open', 'soon', 'overdue', 'review', 'reminders', 'complete']).default('open'), page: z.coerce.number().int().min(1).max(10_000).default(1) }).parse(req.query)
    const filter = {
      ...(req.user.role === 'client' ? { client: req.user.id } : {}),
      ...{ open: { status: 'open' }, complete: { status: 'complete' }, overdue: { status: 'open', dueOn: { $lt: startOfToday() } },
        soon: { status: 'open', dueOn: { $gte: startOfToday(), $lte: new Date(startOfToday().getTime() + 7 * DAY) } },
        review: { status: 'open', 'items.status': 'received' }, reminders: { status: 'open', 'reminder.state': 'draft' } }[q.view],
    }
    const size = 10
    const [rows, total] = await Promise.all([
      DocRequest.find(filter).sort({ dueOn: 1, _id: 1 }).skip((q.page - 1) * size).limit(size).populate<{ client: { name: string } }>('client', 'name'),
      DocRequest.countDocuments(filter),
    ])
    res.json({ total, pages: Math.max(1, Math.ceil(total / size)), rows: rows.map((r) => ({
      id: r._id, title: r.title, client: r.client?.name, dueOn: r.dueOn, status: r.status, total: r.items.length,
      approved: r.items.filter((i) => i.status === 'approved').length, received: r.items.filter((i) => i.status === 'received').length,
    })) })
  })

  api.post('/requests', signedIn, staff, async (req, res) => {
    const b = z.object({
      client: z.string().refine(isValidObjectId, 'Choose a client'), title: z.string().trim().min(3).max(120), dueOn: z.string().date(),
      items: z.array(z.string().trim().min(2).max(100)).min(1).max(30).refine((a) => new Set(a.map((x) => x.toLowerCase())).size === a.length, 'Two documents have the same name'),
    }).parse(req.body)
    if (!await User.exists({ _id: b.client, role: 'client' })) throw new HttpError(400, 'Choose a client.')
    const dueOn = new Date(b.dueOn)
    if (dueOn < startOfToday()) throw new HttpError(400, 'The due date is in the past.')
    const r = await DocRequest.create({ client: b.client, title: b.title, dueOn, items: b.items.map((name) => ({ name })), nextReminderAt: firstReminder(dueOn) })
    await log(r._id, req.user.name, `Asked for ${b.items.length} ${b.items.length === 1 ? 'document' : 'documents'}`)
    res.status(201).json({ id: r._id })
  })

  api.get('/requests/:id', signedIn, async (req, res) => {
    const r = await findRequest(req), isStaff = req.user.role === 'staff'
    const [owner, activity] = await Promise.all([User.findById(r.client), isStaff ? Activity.find({ request: r._id }).sort({ at: -1 }).limit(50) : []])
    res.json({
      id: r._id, title: r.title, client: owner?.name, dueOn: r.dueOn, status: r.status, activity,
      items: r.items.map((i) => ({ id: i._id, name: i.name, status: i.status, note: i.note, file: i.file ? { name: i.file.name, size: i.file.size } : null })),
      reminder: isStaff || r.reminder?.state === 'sent' ? r.reminder : null,
    })
  })

  api.post('/requests/:id/items/:itemId/file', signedIn, client, upload.single('file'), async (req, res) => {
    const { r, item } = await findItem(req)
    if (r.status !== 'open' || item.status === 'approved') throw new HttpError(409, 'This document is already approved.')
    const kind = req.file && kindOf(req.file.buffer)
    if (!req.file || !kind) throw new HttpError(400, 'Send a PDF, PNG or JPG file.')
    const old = item.file?.stored, stored = randomUUID() + kind[1]
    await writeFile(path.join(c.UPLOAD_DIR, stored), req.file.buffer)
    item.set({ status: 'received', note: '', file: { name: path.basename(req.file.originalname).slice(0, 120), stored, size: req.file.size, type: kind[0], at: new Date() } })
    r.reminder = undefined // a draft written before this upload would ask for the wrong things
    try { await r.save() } catch (e) { await unlink(path.join(c.UPLOAD_DIR, stored)); throw e }
    if (old) await unlink(path.join(c.UPLOAD_DIR, old)).catch(() => {})
    await log(r._id, req.user.name, `Uploaded ${item.name}`)
    res.sendStatus(204)
  })

  api.get('/requests/:id/items/:itemId/file', signedIn, async (req, res) => {
    const { item } = await findItem(req)
    if (!item.file?.stored) throw new HttpError(404, 'Nothing has been uploaded yet.')
    res.type(item.file.type!).attachment(item.file.name!).sendFile(path.resolve(c.UPLOAD_DIR, item.file.stored))
  })

  api.post('/requests/:id/items/:itemId/review', signedIn, staff, async (req, res) => {
    const b = z.discriminatedUnion('decision', [
      z.object({ decision: z.literal('approve') }),
      z.object({ decision: z.literal('return'), note: z.string().trim().min(3, 'Say what is wrong').max(300) }),
    ]).parse(req.body)
    const { r, item } = await findItem(req)
    if (item.status !== 'received') throw new HttpError(409, 'There is no new upload to review.')
    item.status = b.decision === 'approve' ? 'approved' : 'returned'
    item.note = b.decision === 'return' ? b.note : ''
    r.reminder = undefined
    if (r.items.every((i) => i.status === 'approved')) r.status = 'complete'
    await r.save()
    await log(r._id, req.user.name, b.decision === 'approve' ? `Approved ${item.name}` : `Sent back ${item.name}: ${b.note}`)
    res.json({ status: r.status })
  })

  api.post('/requests/:id/reminder', signedIn, staff, async (req, res) => {
    const r = await findRequest(req)
    if (r.status !== 'open' || !outstanding(r).length) throw new HttpError(409, 'Nothing is outstanding on this request.')
    await prepareReminder(r, c, req.user.name)
    res.sendStatus(204)
  })

  api.post('/requests/:id/reminder/send', signedIn, staff, async (req, res) => {
    const b = z.object({ subject: z.string().trim().min(3).max(150), body: z.string().trim().min(10).max(1500) }).parse(req.body)
    const r = await findRequest(req)
    // Only the first of two people pressing Send gets a match here, so a client is never reminded twice.
    const claimed = await DocRequest.findOneAndUpdate({ _id: r._id, status: 'open', 'reminder.state': 'draft', __v: r.__v },
      { $set: { 'reminder.state': 'sent', 'reminder.subject': b.subject, 'reminder.body': b.body, 'reminder.at': new Date() }, $inc: { __v: 1 } }, { new: true })
    if (!claimed) throw new HttpError(409, 'This reminder was already sent, or the request changed. Refresh and look again.')
    const owner = await User.findById(r.client)
    try { await deliver(c, { request: r._id, to: owner?.email, ...b }) } catch (e) {
      await DocRequest.updateOne({ _id: r._id, __v: claimed.__v }, { $set: { 'reminder.state': 'draft' }, $inc: { __v: 1 } })
      throw new HttpError(502, `The reminder was not sent: ${(e as Error).message}.`)
    }
    await log(r._id, req.user.name, c.WEBHOOK_URL ? 'Approved and sent the reminder' : 'Approved the reminder (shown in the portal)')
    res.sendStatus(204)
  })

  api.use((_req, _res) => { throw new HttpError(404, 'Not found.') })
  app.get('/health', (_req, res) => { res.json({ ok: true }) })
  app.use('/api', api)
  if (webDir && existsSync(webDir)) {
    app.use(express.static(webDir))
    app.get('/{*any}', (_req, res) => { res.sendFile(path.resolve(webDir, 'index.html')) })
  }

  app.use((e: Error & { status?: number; code?: number | string }, _req: Request, res: Response, _next: NextFunction) => {
    if (e instanceof ZodError) return void res.status(400).json({ error: e.issues.map((i) => `${i.path.join('.') || 'form'}: ${i.message}`).join('. ') })
    if (e instanceof multer.MulterError) return void res.status(400).json({ error: e.code === 'LIMIT_FILE_SIZE' ? 'The file is larger than 5 MB.' : 'The upload was not understood.' })
    if (e.code === 11000) return void res.status(409).json({ error: 'That email is already in use.' })
    if (e.name === 'VersionError') return void res.status(409).json({ error: 'Someone else changed this at the same moment. Refresh and try again.' })
    const status = e.status ?? 500
    if (status >= 500) console.error(e)
    res.status(status).json({ error: status === 500 ? 'Something went wrong.' : e.message })
  })
  return app
}
