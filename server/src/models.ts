import { Schema, model, type HydratedDocument, type InferSchemaType, type Types } from 'mongoose'

const userSchema = new Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ['staff', 'client'], required: true },
}, { timestamps: true })

const itemSchema = new Schema({
  name: { type: String, required: true },
  status: { type: String, enum: ['missing', 'received', 'returned', 'approved'], default: 'missing', required: true },
  note: { type: String, default: '' },
  file: { type: new Schema({ name: String, stored: String, size: Number, type: String, at: Date }, { _id: false }) },
})

const requestSchema = new Schema({
  client: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  title: { type: String, required: true },
  dueOn: { type: Date, required: true },
  status: { type: String, enum: ['open', 'complete'], default: 'open', required: true },
  items: { type: [itemSchema], required: true },
  reminder: {
    type: new Schema({
      subject: String, body: String, at: Date,
      source: { type: String, enum: ['model', 'template'] },
      state: { type: String, enum: ['draft', 'sent'] },
    }, { _id: false }),
  },
  nextReminderAt: { type: Date, required: true },
}, { timestamps: true, optimisticConcurrency: true })
requestSchema.index({ client: 1, status: 1, dueOn: 1 })
requestSchema.index({ status: 1, nextReminderAt: 1 })

const activitySchema = new Schema({
  request: { type: Schema.Types.ObjectId, ref: 'Request', required: true, index: true },
  actor: { type: String, required: true },
  action: { type: String, required: true },
  at: { type: Date, default: Date.now, required: true },
})

export const User = model('User', userSchema)
export const DocRequest = model('Request', requestSchema)
export const Activity = model('Activity', activitySchema)

export type RequestDoc = HydratedDocument<InferSchemaType<typeof requestSchema>>
export const log = (request: Types.ObjectId, actor: string, action: string) => Activity.create({ request, actor, action })
/** What the client still has to send: never sent, or sent back by staff. */
export const outstanding = (r: RequestDoc) => r.items.filter((i) => i.status === 'missing' || i.status === 'returned')
