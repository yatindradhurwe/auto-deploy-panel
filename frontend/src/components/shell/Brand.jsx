import React from 'react'

/** AutoDeploy mark: a build lifting off its base line. */
export function BrandMark({ className = 'w-8 h-8', admin = false }) {
  return (
    <span className={`inline-flex items-center justify-center rounded-[10px] shrink-0 text-onaccent ${admin ? 'bg-purple-600' : 'bg-accent'} ${className}`}>
      <svg viewBox="0 0 24 24" className="w-[62%] h-[62%]" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M6.5 10.5 12 5l5.5 5.5" />
        <path d="M12 5.5V15" />
        <path d="M5 19.5h14" />
      </svg>
    </span>
  )
}

export default function Brand({ admin = false, tag, className = '', labelClassName = '' }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <BrandMark admin={admin} />
      <span className={`text-[15px] font-semibold tracking-tight text-white ${labelClassName}`}>AutoDeploy</span>
      {tag && <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium bg-purple-500/15 text-purple-300 ${labelClassName}`}>{tag}</span>}
    </span>
  )
}
