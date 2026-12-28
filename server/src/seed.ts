// Demo data for an invented firm. It only runs on an empty database.
import bcrypt from 'bcryptjs'
import mongoose from 'mongoose'
import { loadConfig } from './config.js'
import { DocRequest, User, log } from './models.js'
import { firstReminder } from './reminders.js'

const c = loadConfig(), DAY = 86_400_000, password = process.env.SEED_PASSWORD
if (!password || password.length < 10) throw new Error('Set SEED_PASSWORD to at least 10 characters')
await mongoose.connect(c.MONGO_URL)
if (await User.exists({})) { console.log('The database already has users. Nothing was changed.'); process.exit(0) }
const passwordHash = await bcrypt.hash(password, 10)
await User.create({ name: 'Sana Malik', email: 'staff@example.com', role: 'staff', passwordHash })
const day = (n: number) => new Date(new Date(Date.now() + n * DAY).toISOString().slice(0, 10))
const rows: [string, string, [string, number, string[]][]][] = [
  ['Marlow Bakery', 'marlow@example.com', [['2026 tax return', 1, ['Bank statements', 'Payroll summary', 'Shop lease']], ['Quarterly sales tax', 12, ['Sales report', 'Supplier invoices']]]],
  ['Birch Dental', 'birch@example.com', [['2026 tax return', -4, ['Bank statements', 'Equipment receipts', 'Insurance certificate']]]],
  ['Tidewater Motors', 'tidewater@example.com', [['Loan application file', 5, ['Balance sheet', 'Proof of address']]]],
]
for (const [name, email, requests] of rows) {
  const u = await User.create({ name, email, role: 'client', passwordHash })
  for (const [title, due, items] of requests) {
    const r = await DocRequest.create({ client: u._id, title, dueOn: day(due), items: items.map((n) => ({ name: n })), nextReminderAt: firstReminder(day(due)) })
    await log(r._id, 'Sana Malik', `Asked for ${items.length} documents`)
  }
}
console.log('Added 1 staff member, 3 clients and 4 requests')
await mongoose.disconnect()
