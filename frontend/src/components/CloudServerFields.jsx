import React, { useState } from 'react'
import { FileKey, CheckCircle2 } from 'lucide-react'

const PROVIDERS = [
  ['aws', 'Amazon Web Services (EC2)'],
  ['digitalocean', 'DigitalOcean Droplet'],
  ['gcp', 'Google Cloud (Compute Engine)'],
  ['hetzner', 'Hetzner Cloud'],
  ['vultr', 'Vultr Cloud Compute']
]

export const emptyCloudLogin = { cloudProvider: 'aws', ipAddress: '', port: 22, username: '', sshKey: '', password: '' }

/** Body of POST /api/agent/servers for a cloud server. An empty username lets the API find the image's default user. */
export const cloudServerPayload = ({ name, domain = '' }, cloud) => ({
  ...cloud,
  name,
  domain,
  serverType: 'cloud',
  provider: cloud.cloudProvider,
  password: cloud.cloudProvider === 'aws' ? '' : cloud.password
})

const input = 'w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white font-mono focus:border-purple-500 focus:outline-none'
const label = 'block text-slate-300 mb-1 font-semibold'

/** Login details of a cloud server (AWS EC2, …), shared by every "connect server" dialog. */
export default function CloudServerFields({ value, onChange }) {
  const [fileName, setFileName] = useState('')
  const [pasting, setPasting] = useState(false)
  const [fileError, setFileError] = useState('')
  const set = (patch) => onChange({ ...value, ...patch })
  const aws = value.cloudProvider === 'aws'

  const readKey = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (file.size > 32 * 1024) { setFileError(`${file.name} is too large to be a private key.`); return }
    setFileError('')
    setFileName(file.name)
    set({ sshKey: await file.text() })
  }

  return (
    <>
      <div>
        <label className={label}>Cloud Provider</label>
        <select value={value.cloudProvider} onChange={(e) => set({ cloudProvider: e.target.value })} className={input}>
          {PROVIDERS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <div className="col-span-2">
          <label className={label}>{aws ? 'Public IPv4 Address or DNS' : 'Public IP / Host'}</label>
          <input type="text" required value={value.ipAddress} onChange={(e) => set({ ipAddress: e.target.value.trim() })} placeholder="54.210.12.99" className={input} />
        </div>
        <div>
          <label className={label}>SSH Port</label>
          <input type="number" value={value.port} onChange={(e) => set({ port: e.target.value })} className={input} />
        </div>
      </div>

      <div>
        <div className="flex items-center justify-between">
          <label className={label}>{aws ? 'Key Pair File (.pem)' : 'Private SSH Key'}</label>
          <button type="button" onClick={() => setPasting(!pasting)} className="text-[11px] text-purple-400 hover:text-purple-300 mb-1 cursor-pointer">
            {pasting ? 'Upload a file' : 'Paste the key instead'}
          </button>
        </div>
        {pasting ? (
          <textarea rows={4} value={value.sshKey} onChange={(e) => { setFileName(''); set({ sshKey: e.target.value }) }} placeholder="-----BEGIN RSA PRIVATE KEY-----" spellCheck={false} className={`${input} text-[11px]`} />
        ) : (
          <label className="flex items-center gap-2 px-3 py-2.5 bg-slate-950 border border-dashed border-slate-700 hover:border-purple-500 rounded-xl text-slate-300 cursor-pointer">
            {value.sshKey ? <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" /> : <FileKey className="w-4 h-4 text-purple-400 flex-shrink-0" />}
            <span className="truncate">{value.sshKey ? fileName || 'Key added' : 'Choose the private key file…'}</span>
            <input type="file" accept=".pem,.ppk,.key,*" onChange={readKey} className="hidden" />
          </label>
        )}
        {fileError && <p className="text-[11px] text-rose-400 mt-1">{fileError}</p>}
      </div>

      <div className={aws ? '' : 'grid grid-cols-2 gap-2'}>
        <div>
          <label className={label}>SSH Username (Optional)</label>
          <input type="text" value={value.username} onChange={(e) => set({ username: e.target.value.trim() })} placeholder="Detected automatically" autoCapitalize="off" className={input} />
        </div>
        {!aws && (
          <div>
            <label className={label}>Password (if no key)</label>
            <input type="password" autoComplete="new-password" value={value.password} onChange={(e) => set({ password: e.target.value })} className={input} />
          </div>
        )}
      </div>

      <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-[11px] text-slate-400 space-y-1">
        {aws ? (
          <>
            <p><strong className="text-slate-200">Security group:</strong> allow inbound SSH (22), HTTP (80) and HTTPS (443).</p>
            <p><strong className="text-slate-200">System:</strong> Ubuntu 22.04/24.04, Debian 12 or Amazon Linux 2023.</p>
            <p><strong className="text-slate-200">Address:</strong> use an Elastic IP. A normal public IP changes when the instance is stopped.</p>
          </>
        ) : <p>Allow inbound SSH (22), HTTP (80) and HTTPS (443) in the provider's firewall.</p>}
        <p>The first deploy installs Node.js, nginx, PM2 and certbot if they are missing, and adds swap on small servers.</p>
      </div>
    </>
  )
}
