import { getServerById } from './db.service.js'
import { isLocalServer } from './host.service.js'

/**
 * Whether a stored record (mail domain, auto-update config, ...) belongs to the selected server.
 * Records saved without a server, or whose server was removed, stay reachable: on the panel's own
 * machine, and for a customer organization on its servers. Without a selected server all match.
 */
export function belongsToServer(record, server) {
  if (!server) return true
  const owner = record?.serverId ? getServerById(record.serverId) : null
  if (owner) return owner.id === server.id
  if (isLocalServer(server)) return true
  const org = record?.organizationId
  return !!org && org !== 'org-default' && org === server.organizationId
}
