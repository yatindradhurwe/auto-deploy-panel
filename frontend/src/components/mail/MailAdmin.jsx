import React from 'react'
import { Globe, Plus, Trash2, RefreshCw, CheckCircle2, AlertTriangle, Search, Inbox, Pencil, Lock, Unlock, Check, Loader2 } from 'lucide-react'
import { Avatar, Btn, Card, Chip, CopyBtn, IconBtn, fieldCls } from './ui'

const Page = ({ title, subtitle, action, children }) => (
  <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
    <div className="flex flex-wrap items-center gap-3">
      <div className="flex-1 min-w-[200px]"><h2 className="text-[22px] font-normal">{title}</h2>{subtitle && <p className="text-sm text-gm-sub mt-1 max-w-3xl">{subtitle}</p>}</div>
      {action}
    </div>
    {children}
  </div>
)

const STATUS = { active: ['ok', 'Active'], suspended: ['plain', 'Suspended'], needs_password: ['warn', 'Needs a password'] }

function ServerStatus({ m }) {
  const s = m.status
  if (!s) return null
  return (
    <Card className="px-4 py-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
      <span className={`font-medium flex items-center gap-2 ${m.serverReady ? 'text-gm-ok' : 'text-gm-warn'}`}>{m.serverReady ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}{m.serverReady ? 'Mail server running' : 'Mail server needs attention'}</span>
      {Object.entries(s.services).map(([name, up]) => <span key={name} className="flex items-center gap-1.5 text-gm-sub"><span className={`w-2 h-2 rounded-full ${up ? 'bg-gm-ok' : 'bg-gm-danger'}`} />{name}{up ? '' : ' stopped'}</span>)}
      <span className="text-gm-sub break-all">Host {s.mailHost} · HELO {s.heloHost} · IP {s.publicIp}</span>
    </Card>
  )
}

export function Mailboxes({ m }) {
  return (
    <Page title="Mailboxes" subtitle={`Email addresses of ${m.activeServer?.name || 'this server'}. Sending and receiving is handled by the panel's mail server.`} action={<Btn kind="primary" onClick={() => m.setShowCreate(true)}><Plus className="w-4 h-4" /> New mailbox</Btn>}>
      <ServerStatus m={m} />
      <Card className="divide-y divide-gm-line overflow-hidden">
        {m.accounts.length === 0 && <div className="p-10 text-center text-sm text-gm-sub">{m.loading ? 'Loading…' : `No mailboxes on ${m.activeServer?.name || 'this server'} yet. Create one, for example info@yourdomain.com.`}</div>}
        {m.accounts.map((acc) => {
          const pct = Math.min(100, (acc.usedMb / (acc.quotaMb || 1)) * 100)
          const [tone, label] = STATUS[acc.status] || ['plain', acc.status]
          return (
            <div key={acc.id} className="px-4 py-3 flex flex-col md:flex-row md:items-center gap-3 hover:bg-gm-read">
              <div className="flex items-center gap-3 flex-1 min-w-0">
                <Avatar name={acc.email} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap"><span className="text-sm font-medium break-all">{acc.email}</span><Chip tone={tone}>{label}</Chip></div>
                  <div className="mt-1.5 flex items-center gap-2">
                    <div className="h-1 w-40 rounded-full bg-gm-hover overflow-hidden"><div className={`h-full ${pct > 90 ? 'bg-gm-danger' : 'bg-gm-primary'}`} style={{ width: `${pct}%` }} /></div>
                    <span className="text-xs text-gm-sub">{acc.usedMb} of {acc.quotaMb} MB used</span>
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1 pl-[52px] md:pl-0">
                {acc.status === 'active' && <Btn kind="text" onClick={() => m.openMailbox(acc.email)}><Inbox className="w-4 h-4" /> Open</Btn>}
                {acc.status === 'needs_password' && <Btn kind="text" onClick={() => m.startEdit(acc)}>Set password</Btn>}
                <IconBtn label="Edit password and storage" onClick={() => m.startEdit(acc)}><Pencil className="w-4 h-4" /></IconBtn>
                {acc.status !== 'needs_password' && <IconBtn label={acc.status === 'suspended' ? 'Resume' : 'Suspend'} onClick={() => m.toggleSuspend(acc)}>{acc.status === 'suspended' ? <Unlock className="w-4 h-4" /> : <Lock className="w-4 h-4" />}</IconBtn>}
                <IconBtn label="Delete mailbox" className="hover:!text-gm-danger" onClick={() => m.handleDelete(acc)}><Trash2 className="w-4 h-4" /></IconBtn>
              </div>
            </div>
          )
        })}
      </Card>
    </Page>
  )
}

export function AppSettings({ m }) {
  const c = m.clientConfig
  if (!c) return <Page title="Mail app settings"><p className="text-sm text-gm-sub">{m.loading ? 'Loading…' : 'Settings are not available.'}</p></Page>
  const env = `SMTP_HOST=${c.outgoingServer}\nSMTP_PORT=${c.smtpPort}\nSMTP_SECURE=false\nSMTP_USER=you@yourdomain.com\nSMTP_PASS=`
  const groups = [
    ['Incoming mail', [['IMAP server', c.incomingServer], ['IMAP port', c.imapPort, c.imapSecurity], ['POP3 port', c.pop3Port, c.pop3Security]]],
    ['Outgoing mail (SMTP)', [['Server', c.outgoingServer], ['Port', c.smtpPort, c.smtpSecurity], ['Other port', c.smtpsPort, c.smtpsSecurity]]],
    ['Sign-in', [['Username', c.username], ['Authentication', c.authentication]]]
  ]
  return (
    <Page title="Mail app settings" subtitle="Use these in Outlook, Apple Mail, Thunderbird, a phone, or your website.">
      <div className="grid gap-5 lg:grid-cols-2 items-start">
        {groups.map(([title, rows]) => (
          <Card key={title} className="p-5">
            <h3 className="text-base font-medium mb-2">{title}</h3>
            {rows.map(([label, value, note]) => (
              <div key={label} className="flex items-center gap-3 py-1 text-sm"><span className="text-gm-sub w-28 shrink-0">{label}</span><span className="flex-1 min-w-0 break-words">{value}{note && <span className="text-gm-sub"> · {note}</span>}</span><CopyBtn m={m} id={`${title}${label}`} value={value} /></div>
            ))}
          </Card>
        ))}
        <Card className="p-5">
          <div className="flex items-center justify-between mb-2"><h3 className="text-base font-medium">For apps (.env)</h3><CopyBtn m={m} id="env" value={env} /></div>
          <pre className="text-xs leading-5 bg-gm-read rounded-lg p-3 overflow-x-auto">{env}</pre>
        </Card>
      </div>
    </Page>
  )
}

function DnsProvider({ m }) {
  const { dnsConn, dnsForm, setDnsForm, dnsBusy, dnsRun } = m
  return (
    <Card className="p-5 space-y-3">
      <div className="flex items-center gap-2 flex-wrap"><h3 className="text-base font-medium">DNS provider</h3>{dnsConn?.connected ? <Chip tone="ok">Connected · {dnsConn.label} · token {dnsConn.tokenHint}</Chip> : <Chip>Not connected</Chip>}</div>
      {dnsConn?.connected ? (
        <>
          <p className="text-sm text-gm-sub">The panel adds email DNS records (MX, SPF, DKIM, DMARC) for every mail domain automatically, including domains you add later. Other DNS records are never removed.</p>
          <p className="text-sm text-gm-sub break-words">Domains in this account: {dnsConn.zones.join(', ') || 'none'}</p>
          <div className="flex flex-wrap gap-2">
            <Btn kind="primary" onClick={m.autoDnsAll} disabled={!!dnsBusy}>{dnsBusy === 'all' && <Loader2 className="w-4 h-4 animate-spin" />} Set up email DNS for all domains</Btn>
            {dnsConn.canConnect !== false && <Btn kind="text" onClick={m.disconnectDns} disabled={!!dnsBusy}>Disconnect</Btn>}
          </div>
        </>
      ) : dnsConn?.canConnect === false ? (
        <p className="text-sm text-gm-sub">Only the organization's owner can connect a DNS provider.</p>
      ) : (
        <form onSubmit={m.connectDns} className="space-y-3">
          <p className="text-sm text-gm-sub">Connect once and the panel sets up email DNS for all your domains by itself. Where are your domains managed?</p>
          <div className="flex flex-wrap gap-2">
            {Object.entries(dnsConn?.providers || { hostinger: { label: 'Hostinger' }, cloudflare: { label: 'Cloudflare' } }).map(([id, p]) => (
              <Btn key={id} aria-pressed={dnsForm.provider === id} onClick={() => setDnsForm({ ...dnsForm, provider: id })} className={dnsForm.provider === id ? '!bg-gm-active !text-gm-onactive' : ''}>{dnsForm.provider === id && <Check className="w-4 h-4" />}{p.label}</Btn>
            ))}
          </div>
          <p className="text-xs text-gm-sub">Get an API token: {dnsConn?.providers?.[dnsForm.provider]?.tokenHelp}</p>
          <div className="flex gap-2">
            <input type="password" aria-label="API token" autoComplete="off" value={dnsForm.token} onChange={(e) => setDnsForm({ ...dnsForm, token: e.target.value })} placeholder="Paste API token" className={fieldCls} />
            <Btn kind="primary" type="submit" disabled={!dnsForm.token || !!dnsBusy}>{dnsBusy === 'connect' && <Loader2 className="w-4 h-4 animate-spin" />} Connect</Btn>
          </div>
        </form>
      )}
      {dnsRun && (
        <ul className="pt-3 border-t border-gm-line space-y-1.5 text-sm">
          {dnsRun.map((r) => (
            <li key={r.domain} className="flex gap-2 items-start">
              {r.error ? <AlertTriangle className="w-4 h-4 text-gm-warn shrink-0 mt-0.5" /> : <CheckCircle2 className="w-4 h-4 text-gm-ok shrink-0 mt-0.5" />}
              <span><span className="font-medium">{r.domain}</span> <span className="text-gm-sub">{r.error || r.results.map((x) => `${x.record} ${x.action}`).join(' · ')}</span></span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

const HOSTINGER = [['MX', '@', '5', 'mx1.hostinger.com'], ['MX', '@', '10', 'mx2.hostinger.com'], ['TXT', '@', '', 'v=spf1 include:_spf.mail.hostinger.com ~all']]

function DnsRecords({ m }) {
  const { dnsDomain, dnsInfo, dnsLoading, dnsConn, dnsBusy } = m
  if (!dnsDomain) return <Card className="p-10 text-center text-sm text-gm-sub">Select a domain to see the DNS records it needs. Mail is rejected or lands in spam until MX, SPF, DKIM and DMARC are in place.</Card>
  const mx = dnsInfo?.records.find((r) => r.type === 'MX')?.current || ''
  const onHostinger = /mx1\.hostinger\.com/i.test(mx) && /mx2\.hostinger\.com/i.test(mx)
  const auto = dnsInfo?.autoDns
  return (
    <Card className="p-5 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-base font-medium flex-1 min-w-[180px] break-all">DNS for {dnsDomain}</h3>
        <Btn kind="text" onClick={() => m.openDns(dnsDomain)}><RefreshCw className={`w-4 h-4 ${dnsLoading ? 'animate-spin' : ''}`} /> Check again</Btn>
        {dnsConn?.connected && <Btn kind="primary" onClick={() => m.autoDnsOne(dnsDomain)} disabled={!!dnsBusy}>{dnsBusy === dnsDomain && <Loader2 className="w-4 h-4 animate-spin" />} Set up automatically</Btn>}
      </div>
      <p className="text-sm text-gm-sub">{dnsConn?.connected ? 'These are added for you by the connected DNS provider.' : 'Connect your DNS provider above to add these automatically, or add them by hand.'} Changes can take up to an hour to show here.</p>
      {auto && (
        <div className={`p-3 rounded-lg text-sm space-y-1 ${auto.error ? 'bg-gm-warnbg' : 'bg-gm-okbg'}`}>
          <div className="font-medium">Automatic setup · {new Date(auto.at).toLocaleString()}</div>
          {auto.error ? <div>{auto.error}</div> : auto.results.map((r, i) => <div key={i} className="break-words">{r.record} {r.action}: {r.detail}</div>)}
          {auto.results?.some((r) => r.record === 'MX' && r.action === 'skipped') && <button type="button" onClick={() => m.autoDnsOne(dnsDomain, true)} disabled={!!dnsBusy} className="text-gm-primary font-medium hover:underline cursor-pointer">Receive this domain's email on this server instead</button>}
        </div>
      )}
      {dnsLoading && !dnsInfo && <p className="text-sm text-gm-sub">Checking public DNS…</p>}
      {dnsInfo?.records.map((r, i) => (
        <div key={i} className="rounded-lg border border-gm-line overflow-hidden">
          <div className="flex items-center gap-2 px-4 py-2 bg-gm-read">
            {r.ok ? <CheckCircle2 className="w-4 h-4 text-gm-ok shrink-0" /> : <AlertTriangle className="w-4 h-4 text-gm-warn shrink-0" />}
            <span className="text-sm font-medium flex-1">{r.purpose}</span><Chip tone={r.ok ? 'ok' : 'warn'}>{r.ok ? 'Found' : 'Needs attention'}</Chip><Chip>{r.type}</Chip>
          </div>
          <div className="px-4 py-2 grid grid-cols-[64px_1fr_auto] gap-x-3 gap-y-1 text-sm items-center">
            <span className="text-gm-sub">Name</span><span className="break-all">{r.host}</span><CopyBtn m={m} id={`h${i}`} value={r.host} />
            {r.priority ? <><span className="text-gm-sub">Priority</span><span className="col-span-2">{r.priority}</span></> : null}
            <span className="text-gm-sub">Value</span><span className="break-all">{r.value}</span><CopyBtn m={m} id={`v${i}`} value={r.value} />
            <span className="text-gm-sub">Current</span><span className="break-all col-span-2 text-gm-sub">{r.current || 'not found'}</span>
          </div>
          {r.note && <p className="px-4 pb-3 text-sm text-gm-warn">{r.note}</p>}
        </div>
      ))}
      <details className="rounded-lg border border-gm-line" open={onHostinger}>
        <summary className="px-4 py-2.5 text-sm font-medium cursor-pointer">Using Hostinger Email for {dnsDomain}? {onHostinger && <Chip tone="ok">MX points to Hostinger</Chip>}</summary>
        <div className="px-4 pb-4 space-y-2 text-sm">
          <p className="text-gm-sub">Add these records instead of the MX record above so Hostinger receives this domain's mail. Mailboxes on this server stop receiving mail for the domain once MX points to Hostinger.</p>
          <div className="grid grid-cols-[40px_32px_56px_1fr_auto] gap-x-2 gap-y-1 items-center">
            {['Type', 'Name', 'Priority', 'Value', ''].map((h) => <span key={h} className="text-xs text-gm-sub">{h}</span>)}
            {HOSTINGER.map(([t, n, pr, v], i) => <React.Fragment key={i}><span>{t}</span><span>{n}</span><span>{pr || '—'}</span><span className="break-all">{v}</span><CopyBtn m={m} id={`hg${i}`} value={v} /></React.Fragment>)}
          </div>
          <p className="text-xs text-gm-sub">The TXT (SPF) record lets Hostinger send for the domain; keep only one SPF record. Mail apps: IMAP imap.hostinger.com:993 (SSL), SMTP smtp.hostinger.com:465 (SSL) or 587 (STARTTLS); the username is the full email address.</p>
        </div>
      </details>
    </Card>
  )
}

export function Domains({ m }) {
  return (
    <Page title="Domains & DNS" subtitle={`Mail domains of ${m.activeServer?.name || 'this server'}.`}>
      <DnsProvider m={m} />
      <div className="grid grid-cols-1 xl:grid-cols-5 gap-5 items-start">
        <Card className="xl:col-span-2 overflow-hidden">
          <form onSubmit={m.handleAddDomain} className="p-4 flex gap-2 border-b border-gm-line">
            <input required aria-label="New domain" value={m.newDomain} onChange={(e) => m.setNewDomain(e.target.value)} placeholder="yourdomain.com" className={fieldCls} />
            <Btn kind="primary" type="submit"><Plus className="w-4 h-4" /> Add</Btn>
          </form>
          {m.domains.length === 0 && <div className="p-6 text-sm text-gm-sub text-center">No mail domains on {m.activeServer?.name || 'this server'} yet.</div>}
          <div className="divide-y divide-gm-line">
            {m.domains.map((d) => (
              <div key={d.domain} className={`p-4 ${m.dnsDomain === d.domain ? 'bg-gm-active text-gm-onactive' : ''}`}>
                <div className="flex items-center gap-2">
                  <Globe className="w-4 h-4 shrink-0" />
                  <button type="button" onClick={() => m.openDns(d.domain)} className="text-sm font-medium truncate flex-1 text-left hover:underline cursor-pointer">{d.domain}</button>
                  <span className="text-xs whitespace-nowrap">{d.mailboxes} mailbox{d.mailboxes === 1 ? '' : 'es'}</span>
                  <IconBtn label={`Remove ${d.domain}`} className="!w-8 !h-8 hover:!text-gm-danger" onClick={() => m.handleRemoveDomain(d.domain)}><Trash2 className="w-4 h-4" /></IconBtn>
                </div>
                <label className="flex items-center gap-2 mt-2 text-xs"><span className="whitespace-nowrap">Unknown addresses</span>
                  <select value={d.catchAll || ''} onChange={(e) => m.handleCatchAll(d.domain, e.target.value || null)} className="flex-1 min-w-0 h-8 px-2 rounded-lg bg-gm-surface text-gm-text border border-gm-line">
                    <option value="">Reject</option>
                    {m.activeAccounts.map((a) => <option key={a.id} value={a.email}>Send to {a.email}</option>)}
                  </select>
                </label>
                {m.servers.some((s) => s.id !== m.activeServer?.id && s.organizationId === d.organizationId) && (
                  <label className="flex items-center gap-2 mt-2 text-xs"><span className="whitespace-nowrap">Server</span>
                    <select value={m.activeServer?.id || ''} onChange={(e) => m.moveDomain(d.domain, m.servers.find((s) => s.id === e.target.value))} className="flex-1 min-w-0 h-8 px-2 rounded-lg bg-gm-surface text-gm-text border border-gm-line">
                      {m.servers.filter((s) => s.id === m.activeServer?.id || s.organizationId === d.organizationId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </label>
                )}
                {!d.dkimReady && <div className="mt-2"><Chip tone="warn">DKIM key pending</Chip></div>}
              </div>
            ))}
          </div>
        </Card>
        <div className="xl:col-span-3"><DnsRecords m={m} /></div>
      </div>
    </Page>
  )
}

const LOG_TONES = { sent: 'ok', deferred: 'warn', bounced: 'bad' }

export function DeliveryLog({ m }) {
  return (
    <Page title="Delivery log" subtitle="Every delivery attempt for this server's domains. Deferred mail is retried automatically; bounced mail failed for good, and the detail says why.">
      <form onSubmit={(e) => { e.preventDefault(); m.loadLog() }} className="flex items-center gap-2 max-w-xl">
        <div className="relative flex-1"><Search className="w-4 h-4 text-gm-sub absolute left-4 top-1/2 -translate-y-1/2" /><input aria-label="Filter by address" value={m.logFilter} onChange={(e) => m.setLogFilter(e.target.value)} placeholder="Filter by address" className="w-full h-10 pl-11 pr-4 rounded-full bg-gm-search text-sm focus:outline-none focus:ring-2 focus:ring-gm-primary" /></div>
        <IconBtn label="Refresh" type="submit"><RefreshCw className={`w-[18px] h-[18px] ${m.logLoading ? 'animate-spin' : ''}`} /></IconBtn>
      </form>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr>{['Time', 'From', 'To', 'Status', 'Detail'].map((h) => <th key={h} className="text-left px-4 py-3 text-xs font-medium text-gm-sub border-b border-gm-line">{h}</th>)}</tr></thead>
          <tbody>
            {m.logEntries.length === 0 && <tr><td colSpan={5} className="px-4 py-10 text-center text-gm-sub">{m.logLoading ? 'Loading…' : 'No delivery attempts logged yet.'}</td></tr>}
            {m.logEntries.map((e, i) => (
              <tr key={i} className="border-b border-gm-line last:border-0 align-top hover:bg-gm-read">
                <td className="px-4 py-2.5 text-gm-sub whitespace-nowrap">{new Date(e.time).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}</td>
                <td className="px-4 py-2.5">{e.from || '—'}</td><td className="px-4 py-2.5">{e.to}</td>
                <td className="px-4 py-2.5"><Chip tone={LOG_TONES[e.status]}>{e.status}</Chip></td>
                <td className="px-4 py-2.5 text-gm-sub min-w-[240px] break-words">{e.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </Page>
  )
}
