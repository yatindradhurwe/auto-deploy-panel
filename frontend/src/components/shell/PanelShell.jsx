import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { LogOut, Menu as MenuIcon, MoreHorizontal, PanelLeft, X } from 'lucide-react'
import ThemeToggle from '../ThemeToggle'
import Brand from './Brand'
import { Menu, MenuDivider, MenuItem } from './Menu'

/**
 * Frame shared by every panel screen, so the menu never disappears between pages.
 *
 *  phones    slim top bar + bottom tab bar; the "Menu" tab opens a sheet with everything
 *  tablets   top bar whose links collapse into "More" when they do not fit
 *            (layout="side": an icon rail)
 *  desktop   the full top bar (layout="side": a labelled sidebar that can be collapsed)
 *
 * `sections` is [{ title, items: [{ id, label, short, icon }] }]; `primary` lists the ids that get a
 * slot in the phone tab bar. `account` adds links to the user menu: [{ id | href, label, icon }].
 */
export default function PanelShell({
  sections, primary = [], activeId, onSelect, account = [], user, onLogout, onBrandClick,
  layout = 'top', admin = false, tag, controls = null, wide = false, contentKey, children
}) {
  const [sheetOpen, setSheetOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem('shell.collapsed') === '1' } catch { return false } })
  const items = sections.flatMap((s) => s.items)
  const side = layout === 'side'

  const toggleCollapsed = () => {
    setCollapsed(!collapsed)
    try { localStorage.setItem('shell.collapsed', collapsed ? '0' : '1') } catch { /* private mode */ }
  }
  const select = (id) => {
    setSheetOpen(false)
    onSelect(id)
    window.scrollTo(0, 0)
  }

  return (
    <div className="panel-shell min-h-[100dvh] bg-slate-950 app-canvas text-slate-100 flex flex-col font-sans">
      <a href="#panel-main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[70] focus:rounded-lg focus:bg-accent focus:px-3 focus:py-2 focus:text-sm focus:text-onaccent">Skip to content</a>

      <header className="shell-bar sticky z-40 h-14 lg:h-16 shrink-0 border-b border-slate-800 bg-slate-950/85 backdrop-blur-xl">
        <div className="h-full px-3 sm:px-5 flex items-center gap-2 sm:gap-4">
          {side && (
            <button type="button" onClick={toggleCollapsed} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!collapsed} className="hidden lg:inline-flex w-9 h-9 -ml-1 items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer">
              <PanelLeft className="w-[18px] h-[18px]" />
            </button>
          )}
          <button type="button" onClick={() => { onBrandClick ? onBrandClick() : select(items[0].id) }} aria-label="AutoDeploy home" className="shrink-0 rounded-lg cursor-pointer">
            <Brand admin={admin} tag={tag} labelClassName={side ? 'hidden sm:inline' : 'hidden sm:inline md:hidden lg:inline'} />
          </button>

          {side ? <div className="flex-1" /> : <OverflowNav items={items} activeId={activeId} onSelect={select} />}

          <div className="ml-auto flex items-center gap-1.5 sm:gap-2 min-w-0">
            {controls}
            <ThemeToggle compact className="!hidden sm:!inline-flex" />
            <UserMenu user={user} account={account} activeId={activeId} onSelect={select} onLogout={onLogout} admin={admin} />
          </div>
        </div>
      </header>

      <div className="flex-1 flex min-w-0">
        {side && (
          <aside className={`shell-side hidden md:block sticky shrink-0 self-start border-r border-slate-800 overflow-y-auto w-16 ${collapsed ? '' : 'lg:w-60'}`}>
            <nav aria-label="Main" className="p-2.5 pb-6">
              {sections.map((section, i) => (
                <div key={section.title} className={i ? `mt-2 pt-2 border-t border-slate-800/70 ${collapsed ? '' : 'lg:mt-5 lg:pt-0 lg:border-0'}` : ''}>
                  <div className={`hidden px-2.5 pb-1.5 text-xs font-medium text-slate-500 ${collapsed ? '' : 'lg:block'}`}>{section.title}</div>
                  {section.items.map(({ id, label, icon: Icon }) => {
                    const active = activeId === id
                    return (
                      <button
                        key={id}
                        type="button"
                        title={label}
                        aria-label={label}
                        aria-current={active ? 'page' : undefined}
                        onClick={() => select(id)}
                        className={`w-full h-10 lg:h-9 mb-0.5 px-2.5 rounded-lg flex items-center justify-center gap-2.5 text-[13px] font-medium transition-colors cursor-pointer ${collapsed ? '' : 'lg:justify-start'} ${active ? `${admin ? 'bg-purple-500/15' : 'bg-cyan-500/15'} text-white` : 'text-slate-400 hover:text-white hover:bg-slate-800/70'}`}
                      >
                        <Icon className={`w-[18px] h-[18px] shrink-0 ${active ? (admin ? 'text-purple-400' : 'text-cyan-400') : ''}`} />
                        <span className={`hidden truncate ${collapsed ? '' : 'lg:inline'}`}>{label}</span>
                      </button>
                    )
                  })}
                </div>
              ))}
            </nav>
          </aside>
        )}

        <main id="panel-main" key={contentKey} className={`flex-1 min-w-0 w-full ${wide ? 'p-2 sm:p-3' : side ? 'px-4 py-5 sm:p-6 lg:p-8' : 'max-w-[84rem] mx-auto px-4 sm:px-6 py-5 sm:py-8'}`}>
          {children}
        </main>
      </div>

      <TabBar items={primary.map((id) => items.find((i) => i.id === id)).filter(Boolean)} activeId={activeId} sheetOpen={sheetOpen} onSelect={select} onMenu={() => setSheetOpen(true)} admin={admin} />
      {sheetOpen && <NavSheet sections={sections} activeId={activeId} account={account} user={user} admin={admin} onSelect={select} onLogout={onLogout} onClose={() => setSheetOpen(false)} />}
    </div>
  )
}

const MORE_WIDTH = 84

/** Shows as many links as fit and moves the rest into "More"; the current page always stays visible. */
function OverflowNav({ items, activeId, onSelect }) {
  const wrapRef = useRef(null)
  const measureRef = useRef(null)
  const [visible, setVisible] = useState(() => items.map((i) => i.id))
  const key = items.map((i) => i.id + i.label).join('|')

  useLayoutEffect(() => {
    const fit = () => {
      const room = wrapRef.current?.clientWidth || 0
      if (!room) return
      const widths = [...measureRef.current.children].map((el) => el.offsetWidth + 2)
      let next = items.map((i) => i.id)
      if (widths.reduce((a, b) => a + b, 0) > room) {
        const activeIndex = items.findIndex((i) => i.id === activeId)
        let used = MORE_WIDTH + (activeIndex >= 0 ? widths[activeIndex] : 0)
        let full = false
        next = items.filter((_, i) => {
          if (i === activeIndex) return true
          if (full || used + widths[i] > room) { full = true; return false }
          used += widths[i]
          return true
        }).map((i) => i.id)
      }
      setVisible((cur) => (cur.join() === next.join() ? cur : next))
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(wrapRef.current)
    document.fonts?.ready.then(() => wrapRef.current && fit())
    return () => observer.disconnect()
  }, [key, activeId]) // eslint-disable-line react-hooks/exhaustive-deps

  const hidden = items.filter((i) => !visible.includes(i.id))
  const linkClass = 'h-9 px-2.5 lg:px-3 rounded-lg inline-flex items-center gap-2 text-[13px] font-medium whitespace-nowrap shrink-0'

  return (
    <nav ref={wrapRef} aria-label="Main" className="hidden md:flex relative flex-1 min-w-0 items-center gap-0.5">
      <div ref={measureRef} aria-hidden="true" className="absolute left-0 top-0 h-0 w-0 overflow-hidden invisible flex">
        {items.map(({ id, label, short, icon: Icon }) => <span key={id} className={linkClass}><Icon className="w-4 h-4 shrink-0" />{short || label}</span>)}
      </div>
      {items.filter((i) => visible.includes(i.id)).map(({ id, label, short, icon: Icon }) => {
        const active = activeId === id
        return (
          <button key={id} type="button" aria-current={active ? 'page' : undefined} onClick={() => onSelect(id)} className={`${linkClass} transition-colors cursor-pointer ${active ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white hover:bg-slate-800/60'}`}>
            <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-cyan-400' : ''}`} />{short || label}
          </button>
        )
      })}
      {hidden.length > 0 && (
        <Menu align="left" width="w-56" trigger={(props, open) => (
          <button {...props} className={`${linkClass} transition-colors cursor-pointer ${open ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white hover:bg-slate-800/60'}`}>
            <MoreHorizontal className="w-4 h-4" />More
          </button>
        )}>
          {(close) => hidden.map((i) => <MenuItem key={i.id} icon={i.icon} onClick={() => { close(); onSelect(i.id) }}>{i.label}</MenuItem>)}
        </Menu>
      )}
    </nav>
  )
}

const displayName = (user) => user?.fullName || user?.name || user?.email || 'Account'

function UserAvatar({ user, admin }) {
  const initials = displayName(user).trim().split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()
  return <span aria-hidden="true" className={`w-8 h-8 rounded-full inline-flex items-center justify-center text-xs font-semibold shrink-0 ${admin ? 'bg-purple-500/20 text-purple-300' : 'bg-cyan-500/20 text-cyan-300'}`}>{initials || 'U'}</span>
}

function AccountLinks({ account, activeId, onSelect }) {
  return account.map((a) => a.href
    ? <MenuItem key={a.href} icon={a.icon} href={a.href}>{a.label}</MenuItem>
    : <MenuItem key={a.id} icon={a.icon} active={activeId === a.id} onClick={() => onSelect(a.id)}>{a.label}</MenuItem>)
}

export function UserMenu({ user, account, activeId, onSelect, onLogout, admin }) {
  return (
    <Menu width="w-64" trigger={(props, open) => (
      <button {...props} aria-label={`Account menu for ${displayName(user)}`} className={`rounded-full cursor-pointer ring-2 transition-shadow inline-flex ${open ? 'ring-slate-600' : 'ring-transparent hover:ring-slate-700'}`}>
        <UserAvatar user={user} admin={admin} />
      </button>
    )}>
      {(close) => (
        <>
          <div className="px-2.5 pt-1.5 pb-2 min-w-0">
            <div className="text-sm font-semibold text-white truncate">{displayName(user)}</div>
            {user?.email && user.email !== displayName(user) && <div className="text-xs text-slate-500 truncate">{user.email}</div>}
          </div>
          <MenuDivider />
          <AccountLinks account={account} activeId={activeId} onSelect={(id) => { close(); onSelect(id) }} />
          <div className="sm:hidden px-1 pt-2"><ThemeToggle className="w-full justify-between" /></div>
          <MenuDivider />
          <MenuItem icon={LogOut} danger onClick={onLogout}>Log out</MenuItem>
        </>
      )}
    </Menu>
  )
}

function TabBar({ items, activeId, onSelect, onMenu, sheetOpen, admin }) {
  const tone = admin ? 'text-purple-400' : 'text-cyan-400'
  const inBar = items.some((i) => i.id === activeId)
  const tab = (key, Icon, label, active, props) => (
    <button key={key} type="button" {...props} className={`flex-1 min-w-0 h-14 flex flex-col items-center justify-center gap-1 text-[11px] font-medium cursor-pointer ${active ? 'text-white' : 'text-slate-500'}`}>
      <Icon className={`w-5 h-5 ${active ? tone : ''}`} />
      <span className="truncate max-w-full px-0.5">{label}</span>
    </button>
  )
  return (
    <nav aria-label="Quick access" className="shell-tabs md:hidden sticky bottom-0 z-40 flex border-t border-slate-800 bg-slate-950/95 backdrop-blur-xl px-1">
      {items.map(({ id, label, short, icon }) => tab(id, icon, short || label, activeId === id, { onClick: () => onSelect(id), 'aria-current': activeId === id ? 'page' : undefined }))}
      {tab('menu', MenuIcon, 'Menu', !inBar, { onClick: onMenu, 'aria-haspopup': 'dialog', 'aria-expanded': sheetOpen })}
    </nav>
  )
}

/** Phone menu: every section, the account links and the theme switch in one bottom sheet. */
function NavSheet({ sections, activeId, account, user, admin, onSelect, onLogout, onClose }) {
  const closeRef = useRef(null)
  const panelRef = useRef(null)
  const closeFn = useRef(onClose)
  closeFn.current = onClose

  useEffect(() => {
    const before = document.activeElement
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    closeRef.current?.focus()
    // The sheet is phone only: close it when the screen grows into the tablet layout
    const wideScreen = window.matchMedia('(min-width: 768px)')
    const onWide = () => { if (wideScreen.matches) closeFn.current() }
    const onKey = (e) => {
      if (e.key === 'Escape') closeFn.current()
      if (e.key !== 'Tab') return
      const focusable = [...panelRef.current.querySelectorAll('button, a[href]')]
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
    }
    wideScreen.addEventListener('change', onWide)
    document.addEventListener('keydown', onKey)
    return () => {
      wideScreen.removeEventListener('change', onWide)
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflow
      before?.focus?.()
    }
  }, [])

  return createPortal(
    <div className="fixed inset-0 z-[60] md:hidden font-sans text-slate-100">
      <div className="absolute inset-0 bg-black/60 shell-fade" onClick={onClose} />
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label="Menu" className="shell-sheet absolute inset-x-0 bottom-0 max-h-[88dvh] flex flex-col rounded-t-2xl border-t border-slate-700 bg-slate-900">
        <div className="flex items-center gap-3 p-4 border-b border-slate-800">
          <UserAvatar user={user} admin={admin} />
          <div className="flex-1 min-w-0">
            <div className="text-sm font-semibold text-white truncate">{displayName(user)}</div>
            <div className="text-xs text-slate-500 truncate">{user?.email}</div>
          </div>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Close menu" className="w-10 h-10 -mr-2 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white cursor-pointer"><X className="w-5 h-5" /></button>
        </div>
        <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-5">
          {sections.map((section) => (
            <div key={section.title}>
              <div className="text-xs font-medium text-slate-500 mb-2">{section.title}</div>
              <div className="grid grid-cols-2 gap-2">
                {section.items.map(({ id, label, icon: Icon }) => {
                  const active = activeId === id
                  return (
                    <button key={id} type="button" aria-current={active ? 'page' : undefined} onClick={() => onSelect(id)} className={`min-h-[48px] px-3 py-2 rounded-xl border flex items-center gap-2.5 text-[13px] font-medium text-left cursor-pointer ${active ? (admin ? 'border-purple-500/50 bg-purple-500/10 text-white' : 'border-cyan-500/50 bg-cyan-500/10 text-white') : 'border-slate-800 bg-slate-950/50 text-slate-300'}`}>
                      <Icon className={`w-[18px] h-[18px] shrink-0 ${active ? (admin ? 'text-purple-400' : 'text-cyan-400') : 'text-slate-500'}`} />
                      <span className="min-w-0 leading-tight">{label}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
          <div>
            {account.length > 0 && <div className="text-xs font-medium text-slate-500 mb-1">Account</div>}
            <div className="-mx-2.5"><AccountLinks account={account} activeId={activeId} onSelect={onSelect} /></div>
          </div>
        </div>
        <div className="shell-tabs p-4 border-t border-slate-800 flex items-center justify-between gap-3">
          <ThemeToggle />
          <button type="button" onClick={onLogout} className="h-10 px-3 rounded-lg inline-flex items-center gap-2 whitespace-nowrap text-[13px] font-medium text-rose-300 hover:bg-rose-500/10 cursor-pointer"><LogOut className="w-4 h-4" />Log out</button>
        </div>
      </div>
    </div>,
    document.body
  )
}

/** Page title block used at the top of panel screens. */
export function PageHeader({ title, description, actions, flush = false }) {
  return (
    <div className={`flex flex-col md:flex-row md:items-end justify-between gap-4 ${flush ? '' : 'mb-6'}`}>
      <div className="min-w-0">
        <h1 className="text-2xl sm:text-[28px] leading-tight font-semibold text-white tracking-tight">{title}</h1>
        {description && <p className="text-sm text-slate-400 mt-1.5 max-w-2xl">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  )
}
