import { afterEach, expect, it } from 'vitest'
import { draftReminder, problemsIn, template, type Facts } from '../src/draft.js'
import { config, fakeServer, says } from './helpers.js'

const f: Facts = { client: 'Marlow Bakery', title: '2026 tax return', dueOn: '4 January 2027', overdue: false, items: [{ name: 'Bank statements', note: '' }, { name: 'Shop lease', note: 'the last page is not signed' }] }
const good = { subject: 'Documents for your 2026 tax return', body: 'Hello Marlow Bakery, please upload your bank statements and shop lease by 4 January 2027 in your portal.' }
let api: Awaited<ReturnType<typeof fakeServer>> | undefined
afterEach(() => { api?.close(); api = undefined })
const run = async (answers: Parameters<typeof fakeServer>[0], extra = {}) => { api = await fakeServer(answers); return draftReminder(f, config({ LLM_URL: api.url, LLM_KEY: 'k', ...extra }), 1) }

it('accepts a draft that asks for everything and adds nothing', async () => {
  expect(problemsIn(good, f)).toEqual([])
  expect(await run([says(good)])).toMatchObject({ source: 'model', attempts: 1, tokens: 50, problems: [] })
})
it('allows a numbered list', () => { expect(problemsIn({ ...good, body: 'Please upload in your portal by 4 January 2027:\n1. Bank statements\n2. Shop lease' }, f)).toEqual([]) })
it('always writes a template that passes its own rules', () => { expect(problemsIn(template(f), f)).toEqual([]) })
it.each([
  ['a missing document', { ...good, body: good.body.replace(' and shop lease', '') }, 'Shop lease'],
  ['a wrong date', { ...good, body: good.body.replace('4 January', '6 January') }, 'due date'],
  ['an invented fee', { ...good, body: `${good.body} A late fee of 500 will apply.` }, '500'],
  ['a link', { ...good, body: `${good.body} Go to www.example.com.` }, 'link'],
  ['a placeholder', { ...good, body: `${good.body} Regards, [Your Name]` }, 'placeholder'],
])('catches %s', (_n, d, says) => { expect(problemsIn(d, f).join()).toContain(says) })
it('sends a bad draft back once with the reason', async () => {
  const d = await run([says({ ...good, body: `${good.body} A late fee of 500 will apply.` }), says(good)])
  expect(d).toMatchObject({ source: 'model', attempts: 2, tokens: 100 })
  expect(api!.seen[1]!.body).toContain('numbers that were not given: 500')
})
it('uses the template after two bad drafts', async () => { expect(await run([says('Sure! Here is your email')])).toMatchObject({ source: 'template', attempts: 2 }) })
it('tries again when the API is busy', async () => { expect(await run([{ status: 429, body: {} }, says(good)])).toMatchObject({ source: 'model', attempts: 2 }) })
it('gives up on a slow API', async () => { expect(await run([{ ...says(good), wait: 2000 }], { LLM_TIMEOUT_MS: '100' })).toMatchObject({ source: 'template', attempts: 2 }) })
it('does not retry a wrong key', async () => { expect(await run([{ status: 401, body: {} }])).toMatchObject({ source: 'template', attempts: 1 }) })
it('works with no model at all', async () => { expect(await draftReminder(f, config())).toMatchObject({ source: 'template', attempts: 0 }) })
