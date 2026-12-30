import React from 'react'
import { PageHeader } from './shell/PanelShell'
import AdminOverview from './admin/AdminOverview'
import AdminUsers from './admin/AdminUsers'
import AdminOrganizations from './admin/AdminOrganizations'
import AdminPlans from './admin/AdminPlans'
import AdminSettings from './admin/AdminSettings'
import AdminSupport from './admin/AdminSupport'
import { AdminServers, AdminSubscriptions, AdminAuditLog } from './admin/AdminRecords'
import ProfilePage from './ProfilePage'
import AdminTemplates from './admin/AdminTemplates'
import AdminAI from './admin/AdminAI'
import AdminIntegrations from './admin/AdminIntegrations'

const PAGE_TITLES = {
  dashboard: ['Platform overview', 'Users, revenue and activity across every tenant'],
  users: ['Users', 'Create, edit, block and delete accounts, manage roles and reset passwords'],
  organizations: ['Organizations', 'Tenant workspaces, their plans, members and resources'],
  servers: ['Servers', 'Every server connected to the platform: edit, move, block or remove them'],
  subscriptions: ['Subscriptions', 'Plans, billing periods, renewals and a health check that repairs broken billing data'],
  support: ['Support tickets', 'Questions and issues raised by admins from their panel'],
  plans: ['Plans & pricing', 'Limits and prices offered to customers'],
  ai: ['AI models & tokens', 'Claude, ChatGPT and Gemini keys for the project agent, token packs and organization balances'],
  integrations: ['Payments & messaging', 'Razorpay payments, email, SMS and WhatsApp for customer notifications'],
  marketplace: ['Marketplace templates', 'Upload and publish templates customers can deploy in one click'],
  'audit-logs': ['Audit trail', 'Every sign-in and administrative action'],
  settings: ['Platform settings', 'Registration, maintenance mode and announcements'],
  profile: ['My profile', 'Your account details, sign-in email, password and company details']
}

export default function SuperAdminPortal({ activeTab = 'dashboard', apiBaseUrl = '', currentUser, onNavigate = () => {} }) {
  const [title, subtitle] = PAGE_TITLES[activeTab] || PAGE_TITLES.dashboard
  const props = { apiBaseUrl, currentUser, onNavigate }

  return (
    <div className="max-w-7xl mx-auto font-sans">
      <PageHeader title={title} description={subtitle} />
      {activeTab === 'dashboard' && <AdminOverview {...props} />}
      {activeTab === 'users' && <AdminUsers {...props} />}
      {activeTab === 'organizations' && <AdminOrganizations {...props} />}
      {activeTab === 'servers' && <AdminServers {...props} />}
      {activeTab === 'subscriptions' && <AdminSubscriptions {...props} />}
      {activeTab === 'support' && <AdminSupport {...props} />}
      {activeTab === 'plans' && <AdminPlans {...props} />}
      {activeTab === 'ai' && <AdminAI {...props} />}
      {activeTab === 'integrations' && <AdminIntegrations {...props} />}
      {activeTab === 'marketplace' && <AdminTemplates {...props} />}
      {activeTab === 'audit-logs' && <AdminAuditLog {...props} />}
      {activeTab === 'settings' && <AdminSettings {...props} />}
      {activeTab === 'profile' && <ProfilePage apiBaseUrl={apiBaseUrl} />}
    </div>
  )
}
