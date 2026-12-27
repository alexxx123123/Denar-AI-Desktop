import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

function parseOptional(raw, label, validate) {
  if (!raw?.trim()) return null
  try {
    const value = JSON.parse(raw)
    if (!validate(value)) throw new Error()
    return value
  } catch {
    // Never print a configuration value, even when validation fails.
    throw new Error('Invalid public ' + label + ' configuration.')
  }
}
const project = (value) => typeof value === 'string' && /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(value)
const only = (value, keys) =>
  value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every((k) => keys.includes(k))
export function publicCloudConfigs(env) {
  const oauth = parseOptional(
    env.DENAR_GOOGLE_DESKTOP_OAUTH_JSON,
    'desktop OAuth',
    (value) =>
      only(value, ['installed']) &&
      only(value.installed, ['client_id', 'client_secret', 'project_id']) &&
      /^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(value.installed.client_id ?? '') &&
      typeof value.installed.client_secret === 'string' &&
      /^[A-Za-z0-9_-]{1,512}$/.test(value.installed.client_secret) &&
      project(value.installed.project_id)
  )
  const firebase = parseOptional(
    env.DENAR_FIREBASE_CONFIG_JSON,
    'Firebase',
    (value) =>
      only(value, ['projectId', 'apiKey']) &&
      project(value.projectId) &&
      /^AIza[A-Za-z0-9_-]{35}$/.test(value.apiKey ?? '')
  )
  if (firebase && !oauth) throw new Error('Firebase requires the bundled desktop OAuth client for the same project.')
  if (oauth && firebase && oauth.installed.project_id !== firebase.projectId) {
    throw new Error('Desktop OAuth and Firebase must use the same Google Cloud project.')
  }
  return { oauth: oauth ?? {}, firebase: firebase ?? {} }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const configs = publicCloudConfigs(process.env)
  writeFileSync('resources/denar-google-oauth.json', JSON.stringify(configs.oauth))
  writeFileSync('resources/denar-firebase.json', JSON.stringify(configs.firebase))
  console.log('Public desktop OAuth configured:', Boolean(configs.oauth.installed))
  console.log('Public Firebase configured:', Boolean(configs.firebase.projectId))
}
