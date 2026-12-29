import assert from 'node:assert/strict'
import test from 'node:test'

import { publicCloudConfigs } from './denar-cloud-config.mjs'

const oauth = {
  installed: {
    client_id: 'test.apps.googleusercontent.com',
    client_secret: 'public-desktop-test',
    project_id: 'denar-test'
  }
}
const firebase = { projectId: 'denar-test', apiKey: 'AIza' + 'A'.repeat(35) }
const env = (o = oauth, f = firebase) => ({
  DENAR_GOOGLE_DESKTOP_OAUTH_JSON: JSON.stringify(o),
  DENAR_FIREBASE_CONFIG_JSON: JSON.stringify(f)
})
void test('no deployment config preserves the previous local import fallback', () => {
  assert.deepEqual(publicCloudConfigs({}), { oauth: {}, firebase: {} })
})
void test('only the installed-client and public Firebase fields can ship', () => {
  assert.deepEqual(publicCloudConfigs(env()), { oauth, firebase })
  assert.throws(() => publicCloudConfigs(env({ web: oauth.installed })), /Invalid public desktop OAuth/)
  assert.throws(
    () => publicCloudConfigs(env({ installed: { ...oauth.installed, private_key: 'do-not-ship' } })),
    /Invalid public desktop OAuth/
  )
  assert.throws(
    () => publicCloudConfigs(env(oauth, { ...firebase, private_key: 'do-not-ship' })),
    /Invalid public Firebase/
  )
})
void test('mismatched projects fail before packaging', () => {
  assert.throws(
    () => publicCloudConfigs({ DENAR_FIREBASE_CONFIG_JSON: JSON.stringify(firebase) }),
    /requires the bundled desktop OAuth client/
  )
  assert.throws(
    () => publicCloudConfigs(env(oauth, { ...firebase, projectId: 'other-project' })),
    /same Google Cloud project/
  )
})
