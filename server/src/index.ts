import mongoose from 'mongoose'
import { createApp } from './app.js'
import { loadConfig } from './config.js'
import { DocRequest, User } from './models.js'
import { runReminders } from './reminders.js'

const c = loadConfig()
await mongoose.connect(c.MONGO_URL)
await Promise.all([User.init(), DocRequest.init()])
const server = createApp(c, process.env.WEB_DIR ?? '../web/dist').listen(c.PORT, () => console.log(`Client Desk is on http://localhost:${c.PORT}`))

let busy = false
const tick = async () => {
  if (busy) return
  busy = true
  try { const n = await runReminders(c); if (n) console.log(`${n} reminders drafted, waiting for approval`) } catch (e) { console.error('reminder run failed', e) } finally { busy = false }
}
const timer = setInterval(tick, 10 * 60_000)
void tick()

for (const s of ['SIGTERM', 'SIGINT'] as const) process.on(s, () => { clearInterval(timer); server.close(() => void mongoose.disconnect().then(() => process.exit(0))) })
