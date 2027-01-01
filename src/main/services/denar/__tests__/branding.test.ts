import { describe, expect, it } from 'vitest'

import { allowsUpstreamDistribution } from '@main/utils/appEdition'
import { isDataCollectionConsented } from '@main/utils/privacyConsent'
import { denarBrandText, LATEST_PRIVACY_POLICY_VERSION } from '@shared/utils/constants'

describe('Denar visible branding', () => {
  it('never permits upstream distribution or diagnostics even with consent', () => {
    expect(allowsUpstreamDistribution()).toBe(false)
    expect(isDataCollectionConsented(true, LATEST_PRIVACY_POLICY_VERSION)).toBe(false)
    expect(isDataCollectionConsented(false, '')).toBe(false)
  })
  it('renames built-in agent display strings and clarifies context gauge', () => {
    expect(denarBrandText('agent.builtin.cherry_assistant.description', 'Cherry Assistant in Cherry Studio')).toBe(
      'Denar Assistant in Denar AI'
    )
    expect(denarBrandText('settings.about.feedback.agent_error', 'Unable to open Cherry Support')).toBe(
      'Unable to open Denar Support'
    )
    expect(denarBrandText('settings.doctor.agent.messages.plugin_disabled', 'Enable Cherry Doctor')).toBe(
      'Enable Denar Doctor'
    )
    expect(denarBrandText('agent.right_pane.info.context_usage', 'Context usage')).toBe(
      'Context usage (not billed tokens)'
    )
  })
  it('preserves explicit upstream and migration notices', () => {
    for (const key of ['settings.license', 'about.copyright', 'chat.import.source', 'privacy.summary']) {
      expect(denarBrandText(key, 'Cherry Studio / Cherry Assistant')).toBe('Cherry Studio / Cherry Assistant')
    }
  })
})
