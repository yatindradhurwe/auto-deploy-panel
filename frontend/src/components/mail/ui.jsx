import React, { useEffect } from 'react'
import { X, Copy, Check, Eye, EyeOff } from 'lucide-react'

/** Shared pieces of the mail screens. Colours are the `gm-*` classes (index.css, tailwind.config.js). */

const BTN = 'inline-flex items-center justify-center gap-2 rounded-full px-5 h-9 text-sm font-medium whitespace-nowrap transition cursor-pointer disabled:opacity-50 disabled:cursor-default'
const KINDS = {
  primary: 'bg-gm-primary text-gm-onprimary hover:opacity-90',
  outline: 'border border-gm-line text-gm-primary hover:bg-gm-hover',
  text: 'text-gm-primary hover:bg-gm-hover !px-3',
  danger: 'text-gm-danger hover:bg-gm-dangerbg !px-3'
}
export const Btn = ({ kind = 'outline', className = '', type = 'button', ...props }) => <button type={type} className={`${BTN} ${KINDS[kind]} ${className}`} {...props} />

export const IconBtn = ({ label, className = '', children, ...props }) => (
  <button type="button" title={label} aria-label={label} className={`w-9 h-9 shrink-0 rounded-full inline-flex items-center justify-center text-gm-sub hover:bg-gm-hover hover:text-gm-text transition cursor-pointer disabled:opacity-40 disabled:cursor-default ${className}`} {...props}>
    {children}
  </button>
)

export const fieldCls = 'w-full h-10 px-3 rounded-lg bg-gm-surface border border-gm-line text-sm text-gm-text focus:outline-none focus:border-gm-primary focus:ring-1 focus:ring-gm-primary'

export const Card = ({ className = '', ...props }) => <div className={`bg-gm-surface border border-gm-line rounded-2xl ${className}`} {...props} />

const CHIPS = { ok: 'bg-gm-okbg text-gm-ok', warn: 'bg-gm-warnbg text-gm-warn', bad: 'bg-gm-dangerbg text-gm-danger', plain: 'bg-gm-hover text-gm-sub' }
export const Chip = ({ tone = 'plain', children }) => <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${CHIPS[tone]}`}>{children}</span>

export function CopyBtn({ value, m, id }) {
  return <IconBtn label="Copy" className="!w-7 !h-7" onClick={() => m.copy(String(value), id)}>{m.copied === id ? <Check className="w-3.5 h-3.5 text-gm-ok" /> : <Copy className="w-3.5 h-3.5" />}</IconBtn>
}

export function Dialog({ title, onClose, onSubmit, children, actions }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-[70] bg-black/50 flex items-center justify-center p-4">
      <form role="dialog" aria-label={title} onSubmit={onSubmit} className="bg-gm-surface text-gm-text rounded-3xl w-full max-w-md shadow-2xl">
        <div className="pl-6 pr-4 pt-5 pb-2 flex items-center justify-between gap-3">
          <h2 className="text-xl font-normal truncate">{title}</h2>
          <IconBtn label="Close" onClick={onClose}><X className="w-5 h-5" /></IconBtn>
        </div>
        <div className="px-6 py-3 space-y-4 text-sm">{children}</div>
        <div className="px-6 pb-5 pt-2 flex justify-end gap-2">{actions}</div>
      </form>
    </div>
  )
}

export function PasswordField({ m, value, onChange, required, label }) {
  return (
    <div>
      <label className="block text-gm-sub mb-1" htmlFor="gm-password">{label}</label>
      <div className="flex items-center gap-1">
        <input id="gm-password" autoComplete="new-password" required={required} minLength={8} type={m.showPassword ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} className={fieldCls} />
        <IconBtn label={m.showPassword ? 'Hide password' : 'Show password'} onClick={() => m.setShowPassword(!m.showPassword)}>{m.showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}</IconBtn>
        <Btn kind="text" onClick={() => { onChange(m.generatePassword()); m.setShowPassword(true) }}>Generate</Btn>
      </div>
    </div>
  )
}

const AVATARS = ['#1a73e8', '#c5221f', '#188038', '#a142f4', '#b06000', '#007b83', '#c2185b', '#5f6368']
export function Avatar({ name, className = 'w-10 h-10 text-base' }) {
  const s = name || '?'
  let h = 0
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return <span aria-hidden="true" style={{ backgroundColor: AVATARS[h % AVATARS.length] }} className={`rounded-full shrink-0 inline-flex items-center justify-center text-onaccent font-medium uppercase ${className}`}>{(s.match(/[\p{L}\p{N}]/u) || ['?'])[0]}</span>
}

/** Splits `"Name" <a@b.c>` (the first address of a list) into a display name and address. */
export function parseAddress(text = '') {
  const m = String(text).match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>/)
  const email = m ? m[2] : (emailsIn(text)[0] || String(text))
  return { name: (m && m[1].trim()) || email.split('@')[0] || '(unknown)', email }
}
export const emailsIn = (text = '') => String(text).match(/[^\s<>,;"]+@[^\s<>,;"]+/g) || []

export function formatSize(bytes) {
  if (!bytes) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / 1048576).toFixed(1)} MB`
}

export function formatDate(iso) {
  const d = new Date(iso)
  const today = new Date()
  if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (d.getFullYear() === today.getFullYear()) return d.toLocaleDateString([], { month: 'short', day: 'numeric' })
  return d.toLocaleDateString([], { year: '2-digit', month: 'numeric', day: 'numeric' })
}
