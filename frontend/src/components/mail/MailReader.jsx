import React, { useState } from 'react'
import { ArrowLeft, Trash2, Mail, Star, Reply, ReplyAll, Forward, FileText, Download, ChevronDown } from 'lucide-react'
import { Avatar, Btn, IconBtn, emailsIn, formatSize, parseAddress } from './ui'

// Links open in a new tab; scripts stay blocked and the message has no access to the panel
const HEAD = '<base target="_blank"><meta name="referrer" content="no-referrer"><style>body{margin:0;font-family:Roboto,Arial,sans-serif;font-size:14px;color:#1f1f1f}img{max-width:100%}</style>'

export default function MailReader({ m }) {
  const msg = m.openMessage
  const [details, setDetails] = useState(false)
  const from = parseAddress(msg.from)
  const recipients = emailsIn(`${msg.to} ${msg.cc}`)
  const toLine = recipients.map((e) => (e.toLowerCase() === m.mailbox.toLowerCase() ? 'me' : e)).slice(0, 3).join(', ') + (recipients.length > 3 ? ` +${recipients.length - 3}` : '')

  return (
    <>
      <div className="h-12 px-2 sm:px-4 flex items-center gap-1 border-b border-gm-line shrink-0">
        <IconBtn label="Back" onClick={() => m.setOpenMessage(null)}><ArrowLeft className="w-5 h-5" /></IconBtn>
        <span className="w-px h-5 bg-gm-line mx-1" />
        <IconBtn label={msg.folder === 'trash' ? 'Delete forever' : 'Delete'} disabled={m.bulkBusy} onClick={() => m.deleteMails([msg])}><Trash2 className="w-[18px] h-[18px]" /></IconBtn>
        <IconBtn label="Mark as unread" disabled={m.bulkBusy} onClick={() => m.markMails([msg], false)}><Mail className="w-[18px] h-[18px]" /></IconBtn>
      </div>
      <div className="flex-1 overflow-y-auto flex flex-col">
        <div className="px-4 sm:px-6 pt-5 pb-3">
          <h2 className="text-[22px] leading-7 font-normal break-words sm:pl-[52px]">{msg.subject}</h2>
          <div className="flex items-start gap-3 mt-5">
            <Avatar name={from.name} />
            <div className="flex-1 min-w-0 text-sm">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-bold break-all">{from.name}</span>
                <span className="text-xs text-gm-sub break-all">&lt;{from.email}&gt;</span>
              </div>
              <button type="button" aria-expanded={details} onClick={() => setDetails(!details)} className="text-xs text-gm-sub flex items-center gap-1 cursor-pointer max-w-full">
                <span className="truncate">to {toLine || '(undisclosed)'}</span><ChevronDown className="w-3.5 h-3.5 shrink-0" />
              </button>
            </div>
            <span className="hidden sm:block text-xs text-gm-sub pt-1 whitespace-nowrap">{new Date(msg.date).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</span>
            <IconBtn label={msg.flagged ? 'Remove star' : 'Star'} onClick={() => m.toggleStar(msg)}><Star className={`w-[18px] h-[18px] ${msg.flagged ? 'text-gm-star fill-current' : ''}`} /></IconBtn>
            <IconBtn label="Reply" onClick={() => m.startCompose('reply', msg)}><Reply className="w-[18px] h-[18px]" /></IconBtn>
          </div>
          {details && (
            <dl className="mt-3 sm:ml-[52px] p-3 rounded-lg border border-gm-line text-xs grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 break-all">
              {[['from', msg.from], ['to', msg.to], ['cc', msg.cc], ['reply-to', msg.replyTo], ['date', new Date(msg.date).toLocaleString()]].filter(([, v]) => v).map(([k, v]) => <React.Fragment key={k}><dt className="text-gm-sub text-right">{k}:</dt><dd>{v}</dd></React.Fragment>)}
            </dl>
          )}
        </div>

        <div className={`px-4 sm:pl-[76px] sm:pr-6 flex flex-col ${msg.html ? 'flex-1 min-h-[320px]' : ''}`}>
          {msg.html
            ? <iframe title="Message" sandbox="allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" srcDoc={HEAD + msg.html} className="w-full flex-1 min-h-[320px] border-0 rounded-lg bg-onaccent" />
            : <div className="text-sm leading-6 whitespace-pre-wrap break-words">{msg.text}</div>}
        </div>

        {msg.attachments.length > 0 && (
          <div className="px-4 sm:pl-[76px] sm:pr-6 pt-4">
            <div className="border-t border-gm-line pt-3 text-sm font-medium">{msg.attachments.length} attachment{msg.attachments.length === 1 ? '' : 's'}</div>
            <div className="flex flex-wrap gap-3 mt-3">
              {msg.attachments.map((a) => (
                <button type="button" key={a.index} onClick={() => m.downloadAttachment(a)} title={`Download ${a.filename}`} className="group w-52 p-3 rounded-lg border border-gm-line bg-gm-read hover:bg-gm-hover flex items-center gap-3 text-left cursor-pointer">
                  <FileText className="w-6 h-6 text-gm-danger shrink-0" />
                  <span className="min-w-0 flex-1"><span className="block text-sm truncate">{a.filename}</span><span className="block text-xs text-gm-sub">{formatSize(a.size)}</span></span>
                  <Download className="w-4 h-4 text-gm-sub shrink-0" />
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="px-4 sm:pl-[76px] py-6 flex flex-wrap gap-2">
          <Btn onClick={() => m.startCompose('reply', msg)}><Reply className="w-4 h-4" /> Reply</Btn>
          {recipients.length > 1 && <Btn onClick={() => m.startCompose('replyAll', msg)}><ReplyAll className="w-4 h-4" /> Reply all</Btn>}
          <Btn onClick={() => m.startCompose('forward', msg)}><Forward className="w-4 h-4" /> Forward</Btn>
        </div>
      </div>
    </>
  )
}
