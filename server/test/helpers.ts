import { createServer, type Server } from 'node:http'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import bcrypt from 'bcryptjs'
import mongoose from 'mongoose'
import request from 'supertest'
import { createApp } from '../src/app.js'
import { loadConfig, type Config } from '../src/config.js'
import { Activity, DocRequest, User } from '../src/models.js'

export const config = (extra: Record<string, string> = {}): Config => loadConfig({
  JWT_SECRET: 'test-secret-that-is-long-enough-to-use', UPLOAD_DIR: mkdtempSync(path.join(tmpdir(), 'desk-')),
  MONGO_URL: process.env.MONGO_URL ?? 'mongodb://localhost:27017/client-desk-test', ...extra,
})
export const PDF = Buffer.from('%PDF-1.4 test file')
export const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)

export async function connect() { await mongoose.connect(config().MONGO_URL); await Promise.all([User.init(), DocRequest.init()]) }
export async function reset() {
  await Promise.all([User.deleteMany({}), DocRequest.deleteMany({}), Activity.deleteMany({})])
  const passwordHash = await bcrypt.hash('correct-password', 4)
  const [staff, marlow, birch] = await User.create([
    { name: 'Sana', email: 'sana@example.com', role: 'staff', passwordHash },
    { name: 'Marlow Bakery', email: 'marlow@example.com', role: 'client', passwordHash },
    { name: 'Birch Dental', email: 'birch@example.com', role: 'client', passwordHash },
  ], { ordered: true })
  return { staff: staff!, marlow: marlow!, birch: birch! }
}
export async function signIn(c: Config, email: string) {
  const agent = request.agent(createApp(c))
  await agent.post('/api/auth/login').send({ email, password: 'correct-password' }).expect(200)
  return agent
}
type Answer = { status: number; body: unknown; wait?: number }
/** A small web server that gives the answers it was told to, one after another. */
export async function fakeServer(answers: Answer[]) {
  const seen: { headers: Record<string, unknown>; body: string }[] = []
  const server: Server = createServer((req, res) => {
    let body = ''
    req.on('data', (d) => { body += d }).on('end', () => {
      const a = answers[Math.min(seen.length, answers.length - 1)]!
      seen.push({ headers: req.headers, body })
      setTimeout(() => { res.writeHead(a.status, { 'content-type': 'application/json' }); res.end(JSON.stringify(a.body)) }, a.wait ?? 0)
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  return { url, seen, close: () => { server.closeAllConnections(); server.close() } }
}
export const says = (content: unknown): Answer => ({ status: 200, body: { choices: [{ message: { content: typeof content === 'string' ? content : JSON.stringify(content) } }], usage: { total_tokens: 50 } } })
