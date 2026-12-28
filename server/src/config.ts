import { z } from 'zod'

const Env = z.object({
  MONGO_URL: z.string().default('mongodb://localhost:27017/client-desk'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET needs at least 32 characters'),
  PORT: z.coerce.number().default(4000),
  UPLOAD_DIR: z.string().default('uploads'),
  // Any OpenAI-style API: OpenAI, a local Ollama, vLLM. Left empty, reminders use a plain template.
  LLM_URL: z.string().optional().transform((v) => v || undefined),
  LLM_KEY: z.string().default(''),
  LLM_MODEL: z.string().default('gpt-4o-mini'),
  LLM_TIMEOUT_MS: z.coerce.number().default(20_000),
  // Approved reminders are posted here for the firm's own email or WhatsApp system to deliver.
  WEBHOOK_URL: z.string().optional().transform((v) => v || undefined),
  WEBHOOK_SECRET: z.string().default(''),
  COOKIE_SECURE: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
}).refine((e) => !e.WEBHOOK_URL || e.WEBHOOK_SECRET.length >= 16, 'WEBHOOK_SECRET needs at least 16 characters')

export type Config = z.infer<typeof Env>
export const loadConfig = (env: Record<string, string | undefined> = process.env): Config => Env.parse(env)
