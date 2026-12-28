import { StrictMode, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, NavLink, Navigate, Route, Routes } from 'react-router'
import { api, useAction, type Me } from './api'
import { Clients, NewRequest } from './Forms'
import { RequestPage } from './RequestPage'
import { Requests } from './Requests'
import './index.css'

export const Problem = ({ children }: { children?: ReactNode }) => children ? <p role="alert" className="mt-3 text-sm font-medium text-late">{children}</p> : null

function SignIn({ onDone }: { onDone: (m: Me) => void }) {
  const { busy, error, run } = useAction()
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    void run(async () => onDone(await api<Me>('/auth/login', { email: f.get('email'), password: f.get('password') })))
  }
  return (
    <main className="mx-auto grid min-h-dvh max-w-sm content-center px-5">
      <h1 className="text-3xl font-bold tracking-tight">Client Desk</h1>
      <p className="mt-2 text-muted">Send your accountant the documents they asked for, and see what is still missing.</p>
      <form onSubmit={submit} className="mt-8 space-y-4">
        <label className="block text-sm font-semibold">Email<input name="email" type="email" autoComplete="username" required className="field" /></label>
        <label className="block text-sm font-semibold">Password<input name="password" type="password" autoComplete="current-password" required className="field" /></label>
        <button className="btn w-full" disabled={busy}>Sign in</button>
        <Problem>{error}</Problem>
      </form>
    </main>
  )
}

function App() {
  const [me, setMe] = useState<Me | null>(), staff = me?.role === 'staff'
  useEffect(() => {
    api<Me>('/auth/me').then(setMe, () => setMe(null))
    const out = () => setMe(null)
    window.addEventListener('signed-out', out)
    return () => window.removeEventListener('signed-out', out)
  }, [])
  if (me === undefined) return null
  if (!me) return <SignIn onDone={setMe} />
  const tab = ({ isActive }: { isActive: boolean }) => `py-4 text-sm font-semibold ${isActive ? 'text-ink underline decoration-2 underline-offset-8' : 'text-muted hover:text-ink'}`
  return (
    <>
      <header className="border-b border-line bg-wash">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 px-5">
          <Link to="/" className="py-3 text-lg font-bold tracking-tight">Client Desk</Link>
          {staff && <nav className="flex gap-5"><NavLink to="/" end className={tab}>Requests</NavLink><NavLink to="/clients" className={tab}>Clients</NavLink></nav>}
          <span className="ml-auto text-sm text-muted">{me.name}</span>
          <button className="btn-quiet" onClick={() => void api('/auth/logout', {}).finally(() => setMe(null))}>Sign out</button>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-5 py-8">
        <Routes>
          <Route path="/" element={<Requests staff={staff} />} />
          <Route path="/requests/:id" element={<RequestPage staff={staff} />} />
          {staff && <><Route path="/new" element={<NewRequest />} /><Route path="/clients" element={<Clients />} /></>}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </>
  )
}
createRoot(document.getElementById('root')!).render(<StrictMode><BrowserRouter><App /></BrowserRouter></StrictMode>)
