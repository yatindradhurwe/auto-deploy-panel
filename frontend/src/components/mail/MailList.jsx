import React from 'react'
import { RefreshCw, ChevronLeft, ChevronRight, Star, Trash2, Mail, MailOpen, Paperclip } from 'lucide-react'
import { Avatar, IconBtn, formatDate, parseAddress } from './ui'

export default function MailList({ m }) {
  const { list, folder, selected, setSelected, page, setPage, loadingMessages } = m
  const rows = list.messages
  const allSelected = rows.length > 0 && selected.length === rows.length
  const chosen = rows.filter((r) => selected.includes(r.id))
  const first = list.total ? (page - 1) * list.pageSize + 1 : 0
  const last = Math.min(page * list.pageSize, list.total)
  const toggle = (id) => setSelected(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id])
  const deleteLabel = folder === 'trash' ? 'Delete forever' : 'Delete'

  return (
    <>
      <div className="h-12 px-2 sm:px-4 flex items-center gap-1 border-b border-gm-line shrink-0">
        <input type="checkbox" aria-label="Select all" checked={allSelected} onChange={() => setSelected(allSelected ? [] : rows.map((r) => r.id))} className="w-4 h-4 mx-2.5 accent-gm-primary cursor-pointer" />
        {chosen.length > 0 ? (
          <>
            <IconBtn label={deleteLabel} disabled={m.bulkBusy} onClick={() => m.deleteMails(chosen)}><Trash2 className="w-[18px] h-[18px]" /></IconBtn>
            {chosen.some((r) => !r.read)
              ? <IconBtn label="Mark as read" disabled={m.bulkBusy} onClick={() => m.markMails(chosen, true)}><MailOpen className="w-[18px] h-[18px]" /></IconBtn>
              : <IconBtn label="Mark as unread" disabled={m.bulkBusy} onClick={() => m.markMails(chosen, false)}><Mail className="w-[18px] h-[18px]" /></IconBtn>}
            <span className="text-sm text-gm-sub ml-1">{chosen.length} selected</span>
          </>
        ) : (
          <IconBtn label="Refresh" onClick={m.loadMessages}><RefreshCw className={`w-[18px] h-[18px] ${loadingMessages ? 'animate-spin' : ''}`} /></IconBtn>
        )}
        <span className="ml-auto text-xs text-gm-sub whitespace-nowrap">{first}–{last} of {list.total}</span>
        <IconBtn label="Newer" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft className="w-5 h-5" /></IconBtn>
        <IconBtn label="Older" disabled={last >= list.total} onClick={() => setPage(page + 1)}><ChevronRight className="w-5 h-5" /></IconBtn>
      </div>

      <div className="flex-1 overflow-y-auto" aria-busy={loadingMessages}>
        {rows.length === 0 && (
          <div className="py-20 px-6 text-center text-sm text-gm-sub">
            {loadingMessages ? 'Loading…' : m.query ? `No messages matched “${m.query}”.` : folder === 'inbox' ? 'Your inbox is empty.' : `No messages in ${m.folderLabel}.`}
          </div>
        )}
        {rows.map((r) => {
          const outgoing = folder === 'sent' || folder === 'drafts'
          const person = parseAddress(outgoing ? r.to : r.from)
          const isSelected = selected.includes(r.id)
          const strong = r.read ? 'font-normal' : 'font-bold'
          return (
            <div
              key={r.id}
              onClick={() => m.openMail(r)}
              className={`group relative flex items-start md:items-center gap-2 px-2 sm:px-4 py-2.5 md:py-0 md:h-10 border-b border-gm-line text-sm cursor-pointer hover:shadow-[inset_1px_0_0_var(--gm-line),0_1px_3px_rgb(0_0_0/0.3)] hover:z-10 ${isSelected ? 'bg-gm-active text-gm-onactive' : r.read ? 'bg-gm-read' : 'bg-gm-surface'}`}
            >
              <input type="checkbox" aria-label={`Select ${r.subject}`} checked={isSelected} onClick={(e) => e.stopPropagation()} onChange={() => toggle(r.id)} className="hidden md:block w-4 h-4 mx-2.5 accent-gm-primary cursor-pointer shrink-0" />
              <button type="button" aria-label={isSelected ? 'Deselect' : 'Select'} className="md:hidden cursor-pointer" onClick={(e) => { e.stopPropagation(); toggle(r.id) }}>
                <Avatar name={person.name} />
              </button>
              <button type="button" title={r.flagged ? 'Remove star' : 'Star'} aria-label={r.flagged ? 'Remove star' : 'Star'} onClick={(e) => { e.stopPropagation(); m.toggleStar(r) }} className="order-last md:order-none self-end md:self-auto p-1 cursor-pointer shrink-0">
                <Star className={`w-[18px] h-[18px] ${r.flagged ? 'text-gm-star fill-current' : 'text-gm-sub opacity-70 hover:opacity-100'}`} />
              </button>
              <button type="button" className="flex-1 min-w-0 text-left md:flex md:items-center md:gap-4 cursor-pointer">
                <span className="flex items-baseline gap-2 md:w-44 md:shrink-0">
                  <span className={`truncate flex-1 ${strong}`}>{outgoing ? `To: ${person.name}` : person.name}</span>
                  <span className={`md:hidden text-xs shrink-0 ${r.read ? 'text-gm-sub' : 'font-bold'}`}>{formatDate(r.date)}</span>
                </span>
                <span className="block md:flex-1 min-w-0 md:truncate">
                  <span className={`block md:inline truncate ${strong}`}>{r.subject}</span>
                  {r.snippet && <span className={`block md:inline truncate ${isSelected ? '' : 'text-gm-sub'}`}><span className="hidden md:inline"> - </span>{r.snippet}</span>}
                </span>
              </button>
              {r.hasAttachments && <Paperclip aria-label="Has attachments" className="w-4 h-4 text-gm-sub shrink-0 mt-0.5 md:mt-0" />}
              <span className={`hidden md:block w-20 text-right text-xs shrink-0 group-hover:invisible ${r.read ? 'text-gm-sub' : 'font-bold'}`}>{formatDate(r.date)}</span>
              <span className="hidden md:group-hover:flex absolute right-3 inset-y-0 items-center">
                <IconBtn label={deleteLabel} onClick={(e) => { e.stopPropagation(); m.deleteMails([r]) }}><Trash2 className="w-[18px] h-[18px]" /></IconBtn>
                <IconBtn label={r.read ? 'Mark as unread' : 'Mark as read'} onClick={(e) => { e.stopPropagation(); m.markMails([r], !r.read) }}>{r.read ? <Mail className="w-[18px] h-[18px]" /> : <MailOpen className="w-[18px] h-[18px]" />}</IconBtn>
              </span>
            </div>
          )
        })}
      </div>
    </>
  )
}
