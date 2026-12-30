import React, { useEffect, useRef, useState } from 'react'

/** Closes on outside click and Escape. Returns [open, setOpen, ref for the wrapping element]. */
export function useDismissable() {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e) => { if (!ref.current?.contains(e.target)) setOpen(false) }
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      ref.current?.querySelector('[aria-expanded]')?.focus()
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  return [open, setOpen, ref]
}

/** Dropdown anchored to its trigger. `trigger` gets the props to spread on a <button>. */
export function Menu({ trigger, children, align = 'right', width = 'w-60', className = '' }) {
  const [open, setOpen, ref] = useDismissable()
  return (
    <div ref={ref} className={`relative shrink-0 ${className}`}>
      {trigger({ type: 'button', 'aria-haspopup': 'true', 'aria-expanded': open, onClick: () => setOpen(!open) }, open)}
      {open && (
        <div className={`absolute top-full mt-2 z-50 ${align === 'right' ? 'right-0' : 'left-0'} ${width} max-w-[calc(100vw-1.5rem)] rounded-xl border border-slate-700 bg-slate-900 p-1.5 shadow-2xl shell-pop`}>
          {typeof children === 'function' ? children(() => setOpen(false)) : children}
        </div>
      )}
    </div>
  )
}

export function MenuItem({ icon: Icon, children, active = false, danger = false, href, onClick, ...props }) {
  const Tag = href ? 'a' : 'button'
  return (
    <Tag
      {...(href ? { href } : { type: 'button' })}
      onClick={onClick}
      {...props}
      aria-current={active ? 'page' : undefined}
      className={`w-full min-h-[36px] px-2.5 py-2 rounded-lg flex items-center gap-2.5 text-[13px] font-medium text-left transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
        danger ? 'text-rose-300 hover:bg-rose-500/10' : active ? 'bg-slate-800 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
      }`}
    >
      {Icon && <Icon className={`w-4 h-4 shrink-0 ${danger ? '' : active ? 'text-cyan-400' : 'text-slate-500'}`} />}
      <span className="min-w-0 truncate">{children}</span>
    </Tag>
  )
}

export const MenuDivider = () => <div className="my-1.5 h-px bg-slate-800" />
