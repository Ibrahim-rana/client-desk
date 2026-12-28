# Client Desk

A document portal for a small accounting firm. Staff ask a client for documents, the client uploads them, staff approve
each one or send it back, and the app writes the follow-up reminders. **No reminder goes out until a person sends it.**

![The request list, with counts of overdue requests and uploads to review](docs/requests.png)

## What it does

- **Staff** see what is overdue, what needs review and which reminders are waiting. They can create clients and requests.
- **Clients** see only their own requests. They upload files from a phone or computer and read why something was sent back.
- **Automation** finds requests that are nearly due or late, and drafts a reminder listing exactly what is still missing.
- **AI** writes the draft. Plain code then checks it, and a person can edit it before sending.

![A document sent back, and the reminder waiting to be sent](docs/reminder.png)

| Part | Built with |
|---|---|
| Web app | React 19, React Router, TypeScript, Tailwind CSS, Vite |
| API | Node.js, Express 5, TypeScript, Zod |
| Database | MongoDB with Mongoose |
| AI | Any OpenAI-style API: OpenAI, Ollama or vLLM. Optional |
| Tests and packaging | Vitest, Supertest, Docker Compose, GitHub Actions |

## Run it

You need Docker.

```bash
cp env.example .env                                  # then change every value
docker compose up -d --build
docker compose exec app node dist/seed.js            # adds an invented firm with 3 clients
```

Open http://localhost:4000. Sign in as `staff@example.com` or `marlow@example.com` with your `SEED_PASSWORD`.

To work on the code: `npm install`, set `JWT_SECRET`, start a MongoDB on port 27017, then `npm run dev`.

## How the AI part stays safe

A reminder with a made-up fee or a wrong date is worse than none. So every draft goes through plain rules:

1. It must name every missing document and give the exact due date.
2. It may not contain a number, link or email address the firm did not give it, or an unfilled placeholder.
3. A draft that fails is sent back to the model once, with the reasons.
4. If it fails again, or the API is slow, busy or down, a plain template is used. Reminders never stop.

A call gives up after 20 seconds, a busy API is tried once more, and a wrong key is not retried. The time, tokens and any
problems are written in the request's activity log.

| Model | First prompt | Prompt used now |
|---|---|---|
| Qwen 2.5 7B on Ollama | 0 of 10 | **10 of 10** |
| Qwen 2.5 3B on Ollama | not run | **10 of 10** |
| Qwen 2.5 1.5B on Ollama | 0 of 10 | not run |

Ten test reminders each, measured on 28 December 2026 on a GitHub machine with no graphics card
([first run](https://github.com/Ibrahim-rana/client-desk/actions/runs/52357774315),
[second run](https://github.com/Ibrahim-rana/client-desk/actions/runs/52358805479)). The first prompt let models write "[Your Name]" and get dates wrong. An example and a fixed sign-off
solved it, and I stopped counting list numbers as invented ones. I improved it using these same ten cases, so expect some
drafts to fail on new ones. `npm run check-model -w server` runs the check on any model.

## Decisions worth explaining

- **Another client's request looks like it does not exist.** The answer is "not found", not "forbidden".
- **The file's first bytes decide its type.** The name and the type the browser sends can both be false.
- **An upload throws away the waiting draft.** It would ask for something the client has just sent.
- **Two people cannot send the same reminder.** One database update both checks and claims it, so only the first wins. The
  scheduled job claims requests the same way, so running two servers does not write two reminders.
- **The sign-in cookie cannot be read by page scripts**, and it is not sent from other websites.

## Tests

35 tests run against a real MongoDB in GitHub Actions. They cover access between clients, forged sessions, repeated
sign-in guesses, false file types, two people sending at once, failed delivery, and slow, busy or wrong AI answers.

```bash
npm test      # needs a MongoDB on port 27017
```

## Limits

- It is a learning project with an invented firm. No real client has used it.
- The rules catch wrong facts, not a poor tone. That is why a person reads each draft.
- It does not send email itself. It passes an approved reminder to a signed webhook, and shows it in the portal.
- If the webhook receives a reminder but its answer is lost, sending again will deliver it twice.
- Staff set a client's first password. There is no password reset yet.
- Uploads are kept on the server's own disk and are not scanned for viruses.

Built with AI assistance (Claude).
