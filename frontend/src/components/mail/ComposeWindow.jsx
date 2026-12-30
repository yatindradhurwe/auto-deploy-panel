import React, { useState } from 'react'
import { X, Minus, Maximize2, Minimize2, Paperclip, Trash2, Loader2 } from 'lucide-react'
import { Btn, IconBtn, formatSize } from './ui'

/** Docked to the bottom right like a chat window, so the inbox stays usable while writing. */
export default function ComposeWindow({ m }) {
  const { compose, setCompose, sending } = m
  const [size, setSize] = useState('normal') // normal | min | full
  const [showCc, setShowCc] = useState(!!compose.cc)
  const [showBcc, setShowBcc] = useState(false)
  const set = (patch) => setCompose((c) => ({ ...c, ...patch }))
  const small = size === 'min'
  const row = 'flex items-center gap-2 border-b border-gm-line px-4'
  const input = 'flex-1 min-w-0 h-10 bg-transparent text-sm focus:outline-none focus-visible:outline-none'

  return (
    <div className={size === 'full' ? 'fixed inset-0 z-[60] bg-black/50 sm:p-10 flex' : `fixed z-[60] inset-x-0 bottom-0 sm:left-auto sm:right-6 ${small ? 'sm:w-72' : 'top-0 sm:top-auto sm:w-[540px]'}`}>
      <form role="dialog" aria-label="New message" onSubmit={m.handleSend} className={`bg-gm-surface text-gm-text shadow-2xl sm:rounded-t-xl flex flex-col w-full overflow-hidden border border-gm-line ${size === 'full' ? 'm-auto max-w-5xl h-full sm:rounded-xl' : small ? '' : 'h-full sm:h-[min(560px,85vh)]'}`}>
        <div className="h-10 pl-4 pr-1 bg-gm-bar flex items-center shrink-0">
          <span className="text-sm font-medium truncate flex-1">{compose.subject || 'New Message'}</span>
          <IconBtn label={small ? 'Expand' : 'Minimize'} className="!w-8 !h-8" onClick={() => setSize(small ? 'normal' : 'min')}><Minus className="w-4 h-4" /></IconBtn>
          <IconBtn label={size === 'full' ? 'Exit full screen' : 'Full screen'} className="!w-8 !h-8 !hidden sm:!inline-flex" onClick={() => setSize(size === 'full' ? 'normal' : 'full')}>{size === 'full' ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}</IconBtn>
          <IconBtn label="Close" className="!w-8 !h-8" onClick={m.closeCompose}><X className="w-4 h-4" /></IconBtn>
        </div>
        <div className={small ? 'hidden' : 'flex flex-col flex-1 min-h-0'}>
          <div className={row}><span className="text-sm text-gm-sub w-14">From</span><span className="text-sm h-10 flex items-center truncate">{compose.from}</span></div>
          <div className={row}>
            <label htmlFor="gm-to" className="text-sm text-gm-sub w-14">To</label>
            <input id="gm-to" autoFocus={!compose.to} required value={compose.to} onChange={(e) => set({ to: e.target.value })} placeholder="Separate addresses with commas" className={input} />
            {!showCc && <button type="button" onClick={() => setShowCc(true)} className="text-sm text-gm-sub hover:underline cursor-pointer">Cc</button>}
            {!showBcc && <button type="button" onClick={() => setShowBcc(true)} className="text-sm text-gm-sub hover:underline cursor-pointer">Bcc</button>}
          </div>
          {showCc && <div className={row}><label htmlFor="gm-cc" className="text-sm text-gm-sub w-14">Cc</label><input id="gm-cc" value={compose.cc} onChange={(e) => set({ cc: e.target.value })} className={input} /></div>}
          {showBcc && <div className={row}><label htmlFor="gm-bcc" className="text-sm text-gm-sub w-14">Bcc</label><input id="gm-bcc" value={compose.bcc} onChange={(e) => set({ bcc: e.target.value })} className={input} /></div>}
          <div className={row}><input aria-label="Subject" value={compose.subject} onChange={(e) => set({ subject: e.target.value })} placeholder="Subject" className={input} /></div>
          <textarea aria-label="Message" autoFocus={!!compose.to} ref={(el) => { if (el && !el.dataset.ready) { el.dataset.ready = '1'; el.setSelectionRange(0, 0) } }} value={compose.text} onChange={(e) => set({ text: e.target.value })} className="flex-1 min-h-[120px] w-full px-4 py-3 bg-transparent text-sm leading-6 resize-none focus:outline-none focus-visible:outline-none" />
          {compose.files.length > 0 && (
            <div className="px-4 pb-2 flex flex-wrap gap-2 max-h-28 overflow-y-auto">
              {compose.files.map((f, i) => (
                <span key={i} className="max-w-full pl-3 pr-1 h-8 rounded-lg bg-gm-read border border-gm-line text-sm flex items-center gap-2">
                  <span className="truncate text-gm-primary">{f.name}</span><span className="text-xs text-gm-sub whitespace-nowrap">({formatSize(f.size)})</span>
                  <IconBtn label={`Remove ${f.name}`} className="!w-6 !h-6" onClick={() => set({ files: compose.files.filter((_, j) => j !== i) })}><X className="w-3.5 h-3.5" /></IconBtn>
                </span>
              ))}
            </div>
          )}
          {m.composeError && <div role="alert" className="mx-4 mb-2 px-3 py-2 rounded-lg bg-gm-dangerbg text-gm-danger text-sm break-words">{m.composeError}</div>}
          <div className="px-4 py-3 flex items-center gap-1 shrink-0">
            <Btn kind="primary" type="submit" disabled={sending} className="!px-6 mr-1">{sending && <Loader2 className="w-4 h-4 animate-spin" />} Send</Btn>
            <label title="Attach files" className="w-9 h-9 rounded-full inline-flex items-center justify-center text-gm-sub hover:bg-gm-hover cursor-pointer focus-within:ring-2 focus-within:ring-gm-primary">
              <Paperclip className="w-[18px] h-[18px]" />
              <input type="file" multiple aria-label="Attach files" className="sr-only" onChange={(e) => { const added = Array.from(e.target.files || []); e.target.value = ''; setCompose((c) => ({ ...c, files: [...c.files, ...added] })) }} />
            </label>
            <IconBtn label="Discard" className="ml-auto" onClick={m.closeCompose}><Trash2 className="w-[18px] h-[18px]" /></IconBtn>
          </div>
        </div>
      </form>
    </div>
  )
}
