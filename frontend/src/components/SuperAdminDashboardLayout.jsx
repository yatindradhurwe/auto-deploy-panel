import React, { useState, useEffect } from 'react'
import {
  Users, Building, Server, RefreshCw, BarChart3, ShieldCheck, CreditCard, Settings, Tags, LifeBuoy, UserCircle,
  ShoppingBag, Bot, Plug, PanelsTopLeft
} from 'lucide-react'
import SuperAdminPortal from './SuperAdminPortal'
import { useAuth } from '../store/AuthContext'
import { AdminIdempotencyPanel } from './AdminIdempotencyPanel'
import PanelShell from './shell/PanelShell'

export default function SuperAdminDashboardLayout({ apiBaseUrl = '' }) {
  const { user: currentUser, token: jwtToken, logout: onLogout } = useAuth()
  // The tab lives in the URL (/admin/<tab>) so a reload or back/forward keeps the same screen
  const tabFromPath = () => decodeURIComponent(window.location.pathname.split('/')[2] || '') || 'dashboard'
  const [activeTab, setActiveTabState] = useState(tabFromPath) // 'dashboard' | 'users' | 'organizations' | 'servers' | 'subscriptions' | 'support' | 'plans' | 'audit-logs' | 'settings' | 'idempotency' | 'profile'
  const setActiveTab = (tab) => {
    const path = `/admin/${encodeURIComponent(tab)}`
    if (window.location.pathname !== path) window.history.pushState(null, '', path)
    setActiveTabState(tab)
  }

  useEffect(() => {
    const onPop = () => setActiveTabState(tabFromPath())
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  const adminNavSections = [
    {
      title: 'Platform',
      items: [
        { id: 'dashboard', label: 'Overview', icon: BarChart3 },
        { id: 'users', label: 'Users', icon: Users },
        { id: 'organizations', label: 'Organizations', short: 'Orgs', icon: Building },
        { id: 'servers', label: 'Servers', icon: Server }
      ]
    },
    {
      title: 'Business',
      items: [
        { id: 'subscriptions', label: 'Subscriptions', icon: CreditCard },
        { id: 'support', label: 'Support tickets', short: 'Support', icon: LifeBuoy },
        { id: 'plans', label: 'Plans & pricing', icon: Tags },
        { id: 'ai', label: 'AI models & tokens', icon: Bot },
        { id: 'integrations', label: 'Payments & messaging', icon: Plug },
        { id: 'marketplace', label: 'Marketplace', icon: ShoppingBag }
      ]
    },
    {
      title: 'System',
      items: [
        { id: 'audit-logs', label: 'Audit trail', icon: ShieldCheck },
        { id: 'settings', label: 'Settings', icon: Settings },
        { id: 'idempotency', label: 'Idempotency', icon: RefreshCw }
      ]
    }
  ]

  return (
    <PanelShell
      layout="side"
      admin
      tag="Admin"
      sections={adminNavSections}
      primary={['dashboard', 'users', 'organizations', 'support']}
      activeId={activeTab}
      onSelect={setActiveTab}
      account={[
        { id: 'profile', label: 'My profile', icon: UserCircle },
        { href: '/app/dashboard', label: 'My server panel', icon: PanelsTopLeft }
      ]}
      user={currentUser}
      onLogout={onLogout}
    >
      {activeTab === 'idempotency' ? (
        <AdminIdempotencyPanel apiBaseUrl={apiBaseUrl} />
      ) : (
        <SuperAdminPortal activeTab={activeTab} apiBaseUrl={apiBaseUrl} currentUser={currentUser} onNavigate={setActiveTab} />
      )}
    </PanelShell>
  )
}
