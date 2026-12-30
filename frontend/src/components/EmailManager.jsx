import React, { useState, useEffect, useRef } from 'react'
import { Menu, Search, X, Pencil, Inbox, Send, FileText, AlertOctagon, Trash2, Users, Globe, Activity, Settings, AlertTriangle, Mail, RefreshCw, Check, Loader2 } from 'lucide-react'
import { useAuth } from '../store/AuthContext'
import { useServers } from '../store/ServersContext'
import { Avatar, Btn, CopyBtn, Dialog, IconBtn, PasswordField, emailsIn, fieldCls } from './mail/ui'
import MailList from './mail/MailList'
import MailReader from './mail/MailReader'
import ComposeWindow from './mail/ComposeWindow'
import { Mailboxes, AppSettings, Domains, DeliveryLog } from './mail/MailAdmin'

const FOLDERS = [
  { id: 'inbox', label: 'Inbox', icon: Inbox },
  { id: 'sent', label: 'Sent', icon: Send },
  { id: 'drafts', label: 'Drafts', icon: FileText },
  { id: 'junk', label: 'Spam', icon: AlertOctagon },
  { id: 'trash', label: 'Trash', icon: Trash2 }
]
const TABS = [
  { id: 'webmail', label: 'Webmail', icon: Inbox },
  { id: 'mailboxes', label: 'Mailboxes', icon: Users },
  { id: 'domains', label: 'Domains & DNS', icon: Globe },
  { id: 'log', label: 'Delivery log', icon: Activity },
  { id: 'apps', label: 'Mail app settings', icon: Settings }
]
const EMPTY_LIST = { messages: [], total: 0, unread: 0, page: 1, pageSize: 50 }

const readFileBase64 = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(String(reader.result).split(',')[1] || '')
  reader.onerror = reject
  reader.readAsDataURL(file)
})

/** Domain email: a webmail inbox plus the mailbox, DNS and delivery pages. Screens live in ./mail. */
export default function EmailManager() {
  const { token: jwtToken } = useAuth()
  const { activeServer, servers } = useServers()
  const [tab, setTab] = useState('webmail') // webmail | mailboxes | domains | log | apps
  const [status, setStatus] = useState(null)
  const [domains, setDomains] = useState([])
  const [accounts, setAccounts] = useState([])
  const [clientConfig, setClientConfig] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [copied, setCopied] = useState(null)
  const [navOpen, setNavOpen] = useState(false) // folder drawer on small screens
  const [switcherOpen, setSwitcherOpen] = useState(false)
  const noticeTimer = useRef(null)

  // Mailbox modals
  const [showCreate, setShowCreate] = useState(false)
  const [createForm, setCreateForm] = useState({ username: '', domain: '', password: '', quotaMb: 2000 })
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [editAccount, setEditAccount] = useState(null)
  const [editForm, setEditForm] = useState({ password: '', quotaMb: 2000 })

  // Domains
  const [newDomain, setNewDomain] = useState('')
  const [dnsDomain, setDnsDomain] = useState(null)
  const [dnsInfo, setDnsInfo] = useState(null)
  const [dnsLoading, setDnsLoading] = useState(false)
  const [dnsConn, setDnsConn] = useState(null)
  const [dnsForm, setDnsForm] = useState({ provider: 'hostinger', token: '' })
  const [dnsBusy, setDnsBusy] = useState('')
  const [dnsRun, setDnsRun] = useState(null) // results of the last automatic setup

  // Webmail
  const [mailbox, setMailbox] = useState('')
  const [folder, setFolder] = useState('inbox')
  const [list, setList] = useState(EMPTY_LIST)
  const [inboxUnread, setInboxUnread] = useState(0)
  const [page, setPage] = useState(1)
  const [mailSearch, setMailSearch] = useState('')
  const [query, setQuery] = useState('') // the submitted search
  const [selected, setSelected] = useState([])
  const [bulkBusy, setBulkBusy] = useState(false)
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [openMessage, setOpenMessage] = useState(null)
  const [compose, setCompose] = useState(null) // null while no message is being written
  const [composeId, setComposeId] = useState(0)
  const [composeError, setComposeError] = useState(null)
  const [sending, setSending] = useState(false)
  const latestLoad = useRef(0)

  // Delivery log
  const [logEntries, setLogEntries] = useState([])
  const [logFilter, setLogFilter] = useState('')
  const [logLoading, setLogLoading] = useState(false)

  const api = async (url, { method = 'GET', body } = {}) => {
    const res = await fetch(`/api/studio/email${url}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${jwtToken}`,
        'X-Server-Id': activeServer?.id || ''
      },
      body: body ? JSON.stringify(body) : undefined
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || data.success === false) throw new Error(data.error || `Request failed (${res.status})`)
    return data
  }

  const flash = (msg) => {
    setNotice(msg)
    clearTimeout(noticeTimer.current)
    noticeTimer.current = setTimeout(() => setNotice(null), 5000)
  }
  useEffect(() => () => clearTimeout(noticeTimer.current), [])

  const copy = (text, key) => {
    navigator.clipboard?.writeText(text)
    setCopied(key)
    setTimeout(() => setCopied(null), 1500)
  }

  const loadAll = async () => {
    setLoading(true)
    setError(null)
    try {
      const [s, d, a, c, p] = await Promise.all([api('/status'), api('/domains'), api('/accounts'), api('/client-config'), api('/dns-provider').catch(() => null)])
      if (p) setDnsConn(p.connection)
      setStatus(s.status)
      setDomains(d.domains)
      setAccounts(a.accounts)
      setClientConfig(c.settings)
      const usable = a.accounts.filter((x) => x.status === 'active')
      setMailbox((current) => (usable.some((x) => x.email === current) ? current : usable[0]?.email || ''))
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { loadAll() }, [jwtToken, activeServer?.id])

  // ------------------------------------------------------------------ mailboxes
  const handleCreate = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const data = await api('/accounts/create', { method: 'POST', body: createForm })
      flash(data.message)
      setShowCreate(false)
      setCreateForm({ username: '', domain: createForm.domain, password: '', quotaMb: 2000 })
      await loadAll()
      if (!mailbox) setMailbox(data.account.email)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const handleUpdate = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const body = { emailId: editAccount.id, quotaMb: editForm.quotaMb }
      if (editForm.password) body.password = editForm.password
      if (editAccount.status === 'needs_password' && editForm.password) body.status = 'active'
      const data = await api('/accounts/update', { method: 'POST', body })
      flash(data.message)
      setEditAccount(null)
      loadAll()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const toggleSuspend = async (acc) => {
    try {
      const data = await api('/accounts/update', { method: 'POST', body: { emailId: acc.id, status: acc.status === 'suspended' ? 'active' : 'suspended' } })
      flash(data.message)
      loadAll()
    } catch (e) {
      setError(e.message)
    }
  }

  const handleDelete = async (acc) => {
    if (!window.confirm(`Delete mailbox ${acc.email}?\n\nIt will stop receiving mail immediately. Stored mail is archived on the server, not erased.`)) return
    try {
      const data = await api('/accounts/delete', { method: 'POST', body: { emailId: acc.id } })
      flash(data.message)
      loadAll()
    } catch (e) {
      setError(e.message)
    }
  }

  const generatePassword = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#%^&*-_'
    const arr = new Uint32Array(18)
    crypto.getRandomValues(arr)
    return Array.from(arr, n => chars[n % chars.length]).join('')
  }

  const startEdit = (acc) => {
    setEditAccount(acc)
    setEditForm({ password: '', quotaMb: acc.quotaMb })
  }

  // ------------------------------------------------------------------ domains
  const handleAddDomain = async (e) => {
    e.preventDefault()
    try {
      const data = await api('/domains', { method: 'POST', body: { domain: newDomain } })
      flash(data.message)
      setNewDomain('')
      await loadAll()
      openDns(data.domain.domain)
    } catch (err) {
      setError(err.message)
    }
  }

  // ------------------------------------------------------------------ DNS provider (connect once)
  const connectDns = async (e) => {
    e.preventDefault()
    setDnsBusy('connect')
    setError(null)
    try {
      const data = await api('/dns-provider/connect', { method: 'POST', body: dnsForm })
      setDnsConn(data.connection)
      setDnsRun(data.domains)
      setDnsForm({ ...dnsForm, token: '' })
      flash(data.message)
      if (dnsDomain) openDns(dnsDomain)
    } catch (err) {
      setError(err.message)
    } finally {
      setDnsBusy('')
    }
  }

  const disconnectDns = async () => {
    if (!window.confirm('Disconnect the DNS provider? Records already added stay in place; new domains will need DNS added by hand.')) return
    try {
      const data = await api('/dns-provider/disconnect', { method: 'POST' })
      setDnsConn(data.connection)
      setDnsRun(null)
      flash(data.message)
    } catch (err) {
      setError(err.message)
    }
  }

  const autoDnsAll = async () => {
    setDnsBusy('all')
    setError(null)
    try {
      const data = await api('/domains/auto-dns-all', { method: 'POST' })
      setDnsRun(data.domains)
      flash(data.message)
      if (dnsDomain) openDns(dnsDomain)
    } catch (err) {
      setError(err.message)
    } finally {
      setDnsBusy('')
    }
  }

  const autoDnsOne = async (domain, takeOverMx = false) => {
    if (takeOverMx && !window.confirm(`Receive ${domain}'s email on this server instead of its current mail service? Mail stops arriving at the old service.`)) return
    setDnsBusy(domain)
    setError(null)
    try {
      await api('/domains/auto-dns', { method: 'POST', body: { domain, takeOverMx } })
      flash(`Email DNS for ${domain} updated. Public DNS can take a few minutes to show it.`)
      openDns(domain)
    } catch (err) {
      setError(err.message)
      openDns(domain)
    } finally {
      setDnsBusy('')
    }
  }

  const handleRemoveDomain = async (domain) => {
    if (!window.confirm(`Remove ${domain} from the mail server? Mail for it will be rejected.`)) return
    try {
      const data = await api('/domains/delete', { method: 'POST', body: { domain } })
      flash(data.message)
      if (dnsDomain === domain) { setDnsDomain(null); setDnsInfo(null) }
      loadAll()
    } catch (e) {
      setError(e.message)
    }
  }

  const moveDomain = async (domain, server) => {
    if (!window.confirm(`List ${domain} and its mailboxes under ${server.name} instead of ${activeServer?.name || 'this server'}? Mail keeps working as before.`)) return
    try {
      const data = await api('/domains/move', { method: 'POST', body: { domain, serverId: server.id } })
      flash(data.message)
      if (dnsDomain === domain) { setDnsDomain(null); setDnsInfo(null) }
      loadAll()
    } catch (e) {
      setError(e.message)
    }
  }

  const handleCatchAll = async (domain, catchAll) => {
    try {
      const data = await api('/domains/update', { method: 'POST', body: { domain, catchAll } })
      flash(data.message)
      loadAll()
    } catch (e) {
      setError(e.message)
    }
  }

  const openDns = async (domain) => {
    setDnsDomain(domain)
    setDnsLoading(true)
    setDnsInfo(null)
    try {
      setDnsInfo(await api(`/domains/dns?domain=${encodeURIComponent(domain)}`))
    } catch (e) {
      setError(e.message)
    } finally {
      setDnsLoading(false)
    }
  }

  // ------------------------------------------------------------------ webmail
  const loadMessages = async () => {
    if (!mailbox) return
    const load = ++latestLoad.current // a slow answer for the previous folder must not replace this one
    setLoadingMessages(true)
    try {
      const data = await api(`/messages?mailbox=${encodeURIComponent(mailbox)}&folder=${folder}&page=${page}&search=${encodeURIComponent(query)}`)
      if (load !== latestLoad.current) return
      setList(data)
      setSelected([])
      if (folder === 'inbox') setInboxUnread(data.unread)
      if (page > 1 && data.messages.length === 0) setPage(page - 1)
    } catch (e) {
      if (load !== latestLoad.current) return
      setError(e.message)
      setList(EMPTY_LIST)
    } finally {
      if (load === latestLoad.current) setLoadingMessages(false)
    }
  }

  useEffect(() => { if (tab === 'webmail') loadMessages() }, [tab, mailbox, folder, page, query])

  const goTo = (nextTab, nextFolder = folder) => {
    if (nextFolder !== folder) { setList(EMPTY_LIST); setMailSearch(''); setQuery('') }
    setFolder(nextFolder)
    setPage(1)
    setSelected([])
    setOpenMessage(null)
    setTab(nextTab)
    setNavOpen(false)
  }

  const openMailbox = (email) => {
    if (email !== mailbox) { setList(EMPTY_LIST); setInboxUnread(0) }
    setMailbox(email)
    setMailSearch('')
    setQuery('')
    setSwitcherOpen(false)
    goTo('webmail', 'inbox')
  }

  const patchMail = (ids, patch) => {
    setList((l) => ({ ...l, messages: l.messages.map((x) => (ids.includes(x.id) ? { ...x, ...patch } : x)) }))
    setOpenMessage((o) => (o && ids.includes(o.id) ? { ...o, ...patch } : o))
  }
  const countRead = (messages, read) => {
    const changed = messages.filter((x) => (x.read !== false) !== read).length * (read ? -1 : 1)
    setList((l) => ({ ...l, unread: Math.max(0, l.unread + changed) }))
    if (folder === 'inbox') setInboxUnread((n) => Math.max(0, n + changed))
  }

  const openMail = async (m) => {
    try {
      const data = await api(`/message?mailbox=${encodeURIComponent(mailbox)}&folder=${folder}&id=${encodeURIComponent(m.id)}`)
      setOpenMessage(data.message)
      if (!m.read) { countRead([m], true); patchMail([m.id], { read: true }) }
    } catch (e) {
      setError(e.message)
    }
  }

  const toggleStar = async (m) => {
    const flagged = !m.flagged
    patchMail([m.id], { flagged })
    try {
      await api('/read-mark', { method: 'POST', body: { mailbox, folder, messageId: m.id, flagged } })
    } catch (e) {
      patchMail([m.id], { flagged: !flagged })
      setError(e.message)
    }
  }

  /** One request per message; stops at the first failure and always shows what the server has now. */
  const forEachMail = async (messages, request, done) => {
    setBulkBusy(true)
    try {
      for (const x of messages) await request(x)
      flash(done)
    } catch (e) {
      setError(e.message)
    } finally {
      setBulkBusy(false)
      setOpenMessage(null)
      loadMessages()
    }
  }
  const countLabel = (messages) => (messages.length === 1 ? 'Message' : `${messages.length} messages`)

  const markMails = (messages, read) => forEachMail(messages,
    (x) => api('/read-mark', { method: 'POST', body: { mailbox, folder, messageId: x.id, read } }),
    `${countLabel(messages)} marked as ${read ? 'read' : 'unread'}.`)

  const deleteMails = (messages) => {
    const forever = folder === 'trash'
    if (forever && !window.confirm(`Delete ${messages.length === 1 ? 'this message' : `these ${messages.length} messages`} forever? This cannot be undone.`)) return
    forEachMail(messages,
      (x) => api('/messages/delete', { method: 'POST', body: { mailbox, folder, messageId: x.id } }),
      `${countLabel(messages)} ${forever ? 'deleted forever' : 'moved to Trash'}.`)
  }

  const fetchAttachment = async (msg, att) => {
    const res = await fetch(`/api/studio/email/attachment?mailbox=${encodeURIComponent(mailbox)}&folder=${folder}&id=${encodeURIComponent(msg.id)}&index=${att.index}`, {
      headers: { 'Authorization': `Bearer ${jwtToken}`, 'X-Server-Id': activeServer?.id || '' }
    })
    if (!res.ok) throw new Error(`Could not download ${att.filename}.`)
    return res.blob()
  }

  const downloadAttachment = async (att) => {
    try {
      const url = URL.createObjectURL(await fetchAttachment(openMessage, att))
      const a = document.createElement('a')
      a.href = url
      a.download = att.filename
      a.click()
      URL.revokeObjectURL(url)
    } catch (e) {
      setError(e.message)
    }
  }

  const composeDirty = () => compose && (compose.files.length > 0 || ['to', 'cc', 'bcc', 'subject', 'text'].some((k) => compose[k] !== compose.initial[k]))
  const closeCompose = () => {
    if (composeDirty() && !window.confirm('Discard this message? It is not saved as a draft.')) return
    setCompose(null)
    setComposeError(null)
  }

  /** mode: new | reply | replyAll | forward. The sender stays the mailbox it was started from. */
  const startCompose = async (mode = 'new', msg = null) => {
    if (compose && composeDirty() && !window.confirm('Discard the message you are writing and start another?')) return
    const fields = { to: '', cc: '', bcc: '', subject: '', text: '' }
    let files = []
    let inReplyTo = ''
    if (msg) {
      const prefix = mode === 'forward' ? 'Fwd' : 'Re'
      fields.subject = new RegExp(`^${prefix}:`, 'i').test(msg.subject) ? msg.subject : `${prefix}: ${msg.subject}`
      if (mode === 'forward') {
        fields.text = `\n\n---------- Forwarded message ----------\nFrom: ${msg.from}\nDate: ${new Date(msg.date).toLocaleString()}\nSubject: ${msg.subject}\nTo: ${msg.to}\n\n${msg.text || ''}`
        try {
          files = await Promise.all(msg.attachments.map(async (a) => new File([await fetchAttachment(msg, a)], a.filename, { type: a.contentType || '' })))
        } catch (e) {
          return setError(e.message)
        }
      } else {
        const to = emailsIn(folder === 'sent' ? msg.to : msg.replyTo || msg.from)
        fields.to = to.join(', ')
        if (mode === 'replyAll') {
          const skip = new Set([...to, mailbox].map((x) => x.toLowerCase()))
          fields.cc = [...new Set(emailsIn(`${msg.to} ${msg.cc}`))].filter((x) => !skip.has(x.toLowerCase())).join(', ')
        }
        fields.text = `\n\nOn ${new Date(msg.date).toLocaleString()}, ${msg.from} wrote:\n${(msg.text || '').split('\n').map((l) => `> ${l}`).join('\n')}`
        inReplyTo = msg.messageId || ''
      }
    }
    setComposeError(null)
    setComposeId((n) => n + 1)
    setCompose({ ...fields, initial: fields, from: mailbox, inReplyTo, files })
  }

  const handleSend = async (e) => {
    e.preventDefault()
    setSending(true)
    setComposeError(null)
    try {
      const totalSize = compose.files.reduce((s, f) => s + f.size, 0)
      if (totalSize > 7 * 1024 * 1024) throw new Error('Attachments are limited to 7 MB in total.')
      if (compose.files.length > 10) throw new Error('A message can have at most 10 attachments.')
      const attachments = await Promise.all(compose.files.map(async (f) => ({ filename: f.name, contentType: f.type, contentBase64: await readFileBase64(f) })))
      const { from, to, cc, bcc, subject, text, inReplyTo } = compose
      const data = await api('/send', { method: 'POST', body: { from, to, cc, bcc, subject, text, inReplyTo, attachments } })
      flash(data.message)
      setCompose(null)
      if (tab === 'webmail' && folder === 'sent') loadMessages()
    } catch (err) {
      setComposeError(err.message)
    } finally {
      setSending(false)
    }
  }

  // ------------------------------------------------------------------ delivery log
  const loadLog = async () => {
    setLogLoading(true)
    try {
      const data = await api(`/delivery-log?limit=200&address=${encodeURIComponent(logFilter)}`)
      setLogEntries(data.entries || [])
    } catch (e) {
      setError(e.message)
    } finally {
      setLogLoading(false)
    }
  }

  useEffect(() => { if (tab === 'log') loadLog() }, [tab])

  // ------------------------------------------------------------------ render
  const activeAccounts = accounts.filter((a) => a.status === 'active')
  const missingPorts = status ? Object.entries(status.ports).filter(([, p]) => !p.listening).map(([k, p]) => `${k} ${p.port}`) : []
  const serverReady = !status || (status.configured && status.services.postfix && status.services.dovecot && missingPorts.length === 0)
  const folderLabel = FOLDERS.find((f) => f.id === folder)?.label

  const m = {
    activeServer, servers, moveDomain, status, serverReady, accounts, activeAccounts, domains, clientConfig, loading, copied, copy, showPassword, setShowPassword, generatePassword,
    setShowCreate, startEdit, toggleSuspend, handleDelete, openMailbox,
    newDomain, setNewDomain, handleAddDomain, handleRemoveDomain, handleCatchAll, dnsDomain, dnsInfo, dnsLoading, openDns,
    dnsConn, dnsForm, setDnsForm, dnsBusy, dnsRun, connectDns, disconnectDns, autoDnsAll, autoDnsOne,
    mailbox, folder, folderLabel, list, page, setPage, query, selected, setSelected, bulkBusy, loadingMessages, loadMessages,
    openMessage, setOpenMessage, openMail, toggleStar, markMails, deleteMails, downloadAttachment,
    compose, setCompose, composeError, sending, startCompose, closeCompose, handleSend,
    logEntries, logFilter, setLogFilter, logLoading, loadLog
  }

  const navItem = ({ id, label, icon: Icon }, active, onClick, count = 0) => (
    <button key={id} type="button" aria-current={active ? 'page' : undefined} onClick={onClick} className={`w-full h-8 pl-6 pr-3 rounded-r-full flex items-center gap-4 text-sm cursor-pointer transition ${active ? 'bg-gm-active text-gm-onactive font-bold' : 'hover:bg-gm-hover'}`}>
      <Icon className="w-[18px] h-[18px] shrink-0" /><span className={`flex-1 text-left truncate ${count ? 'font-bold' : ''}`}>{label}</span>{count > 0 && <span className="text-xs font-bold">{count}</span>}
    </button>
  )

  return (
    <div className="gm font-gm bg-gm-bg rounded-2xl border border-gm-line overflow-hidden relative flex flex-col h-[calc(100dvh-var(--chrome,5.625rem))] min-h-[520px]">
      {/* Top bar: menu, search, mailbox switcher */}
      <header className="h-16 px-2 sm:px-4 flex items-center gap-2 shrink-0">
        <IconBtn label="Folders" className={tab === 'webmail' ? 'lg:hidden' : '!hidden'} onClick={() => setNavOpen(!navOpen)}><Menu className="w-5 h-5" /></IconBtn>
        <div className="hidden lg:flex items-center gap-3 w-[228px] pl-2 shrink-0">
          <span className="w-9 h-9 rounded-xl bg-gm-primary text-gm-onprimary flex items-center justify-center"><Mail className="w-5 h-5" /></span>
          <h1 className="text-[22px] font-normal text-gm-sub">Mail</h1>
        </div>
        <form role="search" onSubmit={(e) => { e.preventDefault(); setTab('webmail'); setOpenMessage(null); setPage(1); setQuery(mailSearch.trim()); if (mailSearch.trim() === query && page === 1 && tab === 'webmail') loadMessages() }} className="flex-1 max-w-[720px] h-11 rounded-full bg-gm-search flex items-center px-1 focus-within:bg-gm-surface focus-within:shadow-[0_1px_4px_rgb(0_0_0/0.35)]">
          <IconBtn label="Search" type="submit"><Search className="w-5 h-5" /></IconBtn>
          <input aria-label="Search mail" value={mailSearch} onChange={(e) => setMailSearch(e.target.value)} placeholder="Search mail" className="flex-1 min-w-0 bg-transparent text-base px-1 focus:outline-none focus-visible:outline-none" />
          {(mailSearch || query) && <IconBtn label="Clear search" onClick={() => { setMailSearch(''); setQuery(''); setPage(1) }}><X className="w-5 h-5" /></IconBtn>}
        </form>
        <div className="ml-auto flex items-center gap-1 relative">
          <IconBtn label="Reload mailboxes and domains" className="!hidden sm:!inline-flex" onClick={loadAll}><RefreshCw className={`w-[18px] h-[18px] ${loading ? 'animate-spin' : ''}`} /></IconBtn>
          <button type="button" aria-haspopup="true" aria-expanded={switcherOpen} aria-label={`Mailbox: ${mailbox || 'none'}. Switch mailbox`} title={mailbox || 'No mailbox'} onClick={() => setSwitcherOpen(!switcherOpen)} className="p-1 rounded-full hover:bg-gm-hover cursor-pointer"><Avatar name={mailbox || '?'} className="w-8 h-8 text-sm" /></button>
          {switcherOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setSwitcherOpen(false)} />
              <div className="absolute right-0 top-12 z-50 w-80 max-w-[calc(100vw-2rem)] rounded-3xl bg-gm-search border border-gm-line shadow-2xl p-2">
                <div className="px-4 py-3 text-sm text-center font-medium break-all">{mailbox || 'No active mailbox'}</div>
                <div className="rounded-2xl overflow-hidden bg-gm-surface max-h-72 overflow-y-auto divide-y divide-gm-line">
                  {activeAccounts.map((a) => (
                    <button key={a.id} type="button" onClick={() => openMailbox(a.email)} className="w-full px-4 py-2.5 flex items-center gap-3 text-sm text-left hover:bg-gm-hover cursor-pointer">
                      <Avatar name={a.email} className="w-8 h-8 text-sm" /><span className="flex-1 truncate">{a.email}</span>{a.email === mailbox && <Check className="w-4 h-4 text-gm-primary" />}
                    </button>
                  ))}
                  <button type="button" onClick={() => { setSwitcherOpen(false); setShowCreate(true) }} className="w-full px-4 py-3 text-sm text-gm-primary font-medium text-left hover:bg-gm-hover cursor-pointer">+ New mailbox</button>
                </div>
              </div>
            </>
          )}
        </div>
      </header>

      <div role="tablist" aria-label="Email sections" className="px-2 sm:px-4 mb-3 flex gap-1 overflow-x-auto no-scrollbar border-b border-gm-line shrink-0">
        {TABS.map(({ id, label, icon: Icon }) => {
          const count = id === 'webmail' ? inboxUnread : id === 'mailboxes' ? accounts.length : id === 'domains' ? domains.length : 0
          return (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => goTo(id)} className={`h-11 px-4 flex items-center gap-2 text-sm font-medium whitespace-nowrap border-b-[3px] rounded-t-lg transition cursor-pointer ${tab === id ? 'border-gm-primary text-gm-primary' : 'border-transparent text-gm-sub hover:bg-gm-hover hover:text-gm-text'}`}>
              <Icon className="w-[18px] h-[18px] shrink-0" /> {label}
              {count > 0 && <span className={`min-w-[20px] px-1.5 py-0.5 rounded-full text-xs text-center ${tab === id ? 'bg-gm-active text-gm-onactive' : 'bg-gm-hover'}`}>{count}</span>}
            </button>
          )
        })}
      </div>

      <div className="flex-1 min-h-0 flex relative">
        {navOpen && <div className="lg:hidden absolute inset-0 z-20 bg-black/40" onClick={() => setNavOpen(false)} />}
        <nav aria-label="Mail" className={`${tab !== 'webmail' ? 'hidden' : navOpen ? 'flex' : 'hidden lg:flex'} absolute lg:static inset-y-0 left-0 z-30 w-[244px] shrink-0 bg-gm-bg flex-col pr-3 pb-4 overflow-y-auto`}>
          <div className="px-2 pt-1 pb-4">
            <button type="button" disabled={!mailbox} onClick={() => { setNavOpen(false); startCompose() }} className="h-14 pl-4 pr-6 rounded-2xl bg-gm-compose text-gm-oncompose text-sm font-medium flex items-center gap-3 hover:shadow-md cursor-pointer disabled:opacity-50 disabled:cursor-default"><Pencil className="w-5 h-5" /> Compose</button>
          </div>
          {FOLDERS.map((f) => navItem(f, tab === 'webmail' && folder === f.id, () => goTo('webmail', f.id), f.id === 'inbox' ? inboxUnread : folder === f.id ? list.unread : 0))}
          {status && <div className="mt-auto pt-5 pl-6 text-xs text-gm-sub flex items-center gap-2"><span className={`w-2 h-2 rounded-full ${serverReady ? 'bg-gm-ok' : 'bg-gm-warn'}`} />{serverReady ? 'Mail server running' : 'Mail server needs attention'}</div>}
        </nav>

        <main className={`flex-1 min-w-0 bg-gm-surface lg:rounded-2xl lg:mr-4 lg:mb-4 flex flex-col overflow-hidden ${tab === 'webmail' ? '' : 'lg:ml-4'}`}>
          {!serverReady && (
            <div className="px-5 py-3 bg-gm-warnbg text-sm space-y-2 shrink-0">
              <div className="flex items-center gap-2 font-medium text-gm-warn"><AlertTriangle className="w-4 h-4 shrink-0" />{status.configured ? 'The mail server is not fully running' : 'The mail server is not set up yet, so mailboxes cannot send or receive'}</div>
              <div className="text-xs flex flex-wrap gap-x-4">{Object.entries(status.services).map(([k, v]) => <span key={k}>{k}: {v ? 'running' : 'stopped'}</span>)}{missingPorts.length > 0 && <span>not listening: {missingPorts.join(', ')}</span>}</div>
              <div className="flex items-center gap-2"><code className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-gm-surface text-xs overflow-x-auto whitespace-nowrap">{status.setupCommand}</code><CopyBtn m={m} id="setup" value={status.setupCommand} /></div>
              <p className="text-xs">Run this once on the server as root. It configures Postfix, Dovecot and DKIM, and is safe to run again.</p>
            </div>
          )}
          {error && (
            <div role="alert" className="px-5 py-2.5 bg-gm-dangerbg text-gm-danger text-sm flex items-start gap-3 shrink-0">
              <AlertTriangle className="w-4 h-4 mt-1 shrink-0" /><span className="flex-1 whitespace-pre-wrap break-words max-h-32 overflow-y-auto mt-0.5">{error}</span>
              <IconBtn label="Dismiss" className="!w-7 !h-7" onClick={() => setError(null)}><X className="w-4 h-4" /></IconBtn>
            </div>
          )}
          {tab === 'webmail' && (activeAccounts.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-4 p-8 text-center text-sm text-gm-sub">
              <Mail className="w-16 h-16 opacity-40" />
              {loading ? 'Loading your mail…' : <>There is no active mailbox on {activeServer?.name || 'this server'} yet.<Btn kind="primary" onClick={() => setTab('mailboxes')}>Go to mailboxes</Btn></>}
            </div>
          ) : openMessage ? <MailReader key={openMessage.id} m={m} /> : <MailList m={m} />)}
          {tab === 'mailboxes' && <Mailboxes m={m} />}
          {tab === 'domains' && <Domains m={m} />}
          {tab === 'log' && <DeliveryLog m={m} />}
          {tab === 'apps' && <AppSettings m={m} />}
        </main>
      </div>

      {mailbox && tab === 'webmail' && !compose && <button type="button" aria-label="Compose" onClick={() => startCompose()} className="lg:hidden absolute right-4 bottom-4 z-10 w-14 h-14 rounded-2xl bg-gm-compose text-gm-oncompose shadow-lg flex items-center justify-center cursor-pointer"><Pencil className="w-5 h-5" /></button>}

      <div aria-live="polite">
        {notice && <div className="fixed left-4 right-4 sm:right-auto sm:left-6 bottom-6 z-[80] sm:max-w-md px-4 py-3 rounded-lg bg-[#303134] text-onaccent text-sm shadow-lg flex items-center gap-3"><span className="flex-1 break-words">{notice}</span><button type="button" aria-label="Dismiss" onClick={() => setNotice(null)} className="cursor-pointer"><X className="w-4 h-4" /></button></div>}
      </div>

      {compose && <ComposeWindow key={composeId} m={m} />}

      {showCreate && (
        <Dialog title="New mailbox" onClose={() => setShowCreate(false)} onSubmit={handleCreate} actions={<><Btn kind="text" onClick={() => setShowCreate(false)}>Cancel</Btn><Btn kind="primary" type="submit" disabled={busy}>{busy && <Loader2 className="w-4 h-4 animate-spin" />} Create</Btn></>}>
          {error && <div role="alert" className="px-3 py-2 rounded-lg bg-gm-dangerbg text-gm-danger">{error}</div>}
          <div>
            <span className="block text-gm-sub mb-1">Address</span>
            <div className="flex items-center gap-1.5">
              <input required aria-label="Name before the @" value={createForm.username} onChange={(e) => setCreateForm((f) => ({ ...f, username: e.target.value.toLowerCase() }))} placeholder="info" className={fieldCls} />
              <span className="text-gm-sub">@</span>
              <input required aria-label="Domain" list="mail-domains" value={createForm.domain} onChange={(e) => setCreateForm((f) => ({ ...f, domain: e.target.value.toLowerCase() }))} placeholder="yourdomain.com" className={fieldCls} />
              <datalist id="mail-domains">{domains.map((d) => <option key={d.domain} value={d.domain} />)}</datalist>
            </div>
          </div>
          <PasswordField m={m} required label="Password (at least 8 characters)" value={createForm.password} onChange={(password) => setCreateForm((f) => ({ ...f, password }))} />
          <label className="block"><span className="block text-gm-sub mb-1">Storage (MB)</span><input type="number" min={50} max={102400} value={createForm.quotaMb} onChange={(e) => setCreateForm((f) => ({ ...f, quotaMb: e.target.value }))} className={fieldCls} /></label>
          <p className="text-xs text-gm-sub">A new domain is added automatically. Its DNS records are listed under Domains &amp; DNS.</p>
        </Dialog>
      )}

      {editAccount && (
        <Dialog title={editAccount.email} onClose={() => setEditAccount(null)} onSubmit={handleUpdate} actions={<><Btn kind="text" onClick={() => setEditAccount(null)}>Cancel</Btn><Btn kind="primary" type="submit" disabled={busy}>Save</Btn></>}>
          {error && <div role="alert" className="px-3 py-2 rounded-lg bg-gm-dangerbg text-gm-danger">{error}</div>}
          <PasswordField m={m} required={editAccount.status === 'needs_password'} label={editAccount.status === 'needs_password' ? 'Password (required to activate)' : 'New password (leave empty to keep)'} value={editForm.password} onChange={(password) => setEditForm((f) => ({ ...f, password }))} />
          <label className="block"><span className="block text-gm-sub mb-1">Storage (MB)</span><input type="number" min={50} max={102400} value={editForm.quotaMb} onChange={(e) => setEditForm((f) => ({ ...f, quotaMb: e.target.value }))} className={fieldCls} /></label>
        </Dialog>
      )}
    </div>
  )
}
