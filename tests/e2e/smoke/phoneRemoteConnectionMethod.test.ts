import fr from '../../../src/renderer/i18n/locales/fr-fr.json'
import it from '../../../src/renderer/i18n/locales/it-it.json'
import pt from '../../../src/renderer/i18n/locales/pt-pt.json'
import { LATEST_PRIVACY_POLICY_VERSION } from '../../../src/shared/utils/constants'
import { type ElectronFixtures, expect, test } from './fixtures/electron.fixture'

async function openPhoneRemote(
  { mainWindow, electronApp }: ElectronFixtures,
  language: 'en-US' | 'fr-FR' | 'it-IT' | 'pt-PT'
) {
  await mainWindow.evaluate(
    async ({ version, language, font }) => {
      await window.api.preference.setMultiple({
        'app.privacy.policy_version': version,
        'app.onboarding.provider_setup.status': 'skipped',
        'app.language': language,
        ...(language !== 'en-US' && { 'ui.theme_user.font_family': font }),
        'app.zoom_factor': 2,
        'feature.remote_access.relay_mode': 'custom',
        'feature.remote_access.relay_origin': '',
        'feature.remote_access.relay_enabled': false
      })
      await window.api.ipcApi.request('tab.detach', {
        id: crypto.randomUUID(),
        url: '/app/phone-remote',
        title: 'Phone Remote',
        type: 'route'
      })
    },
    {
      version: LATEST_PRIVACY_POLICY_VERSION,
      language,
      font: process.platform === 'darwin' ? 'Menlo' : process.platform === 'win32' ? 'Courier New' : 'DejaVu Sans Mono'
    }
  )

  const detached = () => electronApp.windows().find((page) => page.url().includes('/windows/subWindow/'))
  await expect.poll(() => Boolean(detached())).toBe(true)
  const page = detached()!
  const win = await electronApp.browserWindow(page)
  await win.evaluate((window) => {
    window.setContentSize(400, 300)
    window.webContents.setZoomFactor(2)
  })
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([200, 150])

  return page
}

test('keeps the focused connection method readable in the smallest detached window at 200% zoom', async ({
  mainWindow,
  electronApp
}) => {
  const page = await openPhoneRemote({ mainWindow, electronApp }, 'en-US')
  await page.getByRole('button', { name: 'Already installed, pair device' }).click()
  const methods = page.getByRole('radiogroup', { name: 'Connection path' })
  const lan = methods.getByRole('radio', { name: 'LAN / VPN connection' })
  const relay = methods.getByRole('radio', { name: 'Self-hosted Relay' })
  await expect(lan).toBeChecked()
  await lan.evaluate((element) => element.scrollIntoView({ block: 'center' }))
  await lan.focus()
  await expect(lan).toBeFocused()
  await expect(lan).toBeInViewport({ ratio: 0.99 })

  await page.keyboard.press('ArrowDown')
  await expect(relay).toBeChecked()
  await expect(relay).toBeFocused()
  await expect(relay).toBeInViewport({ ratio: 0.99 })
  await expect(page.getByRole('textbox', { name: 'Relay server address' })).toBeVisible()
  await page.keyboard.press('ArrowUp')
  await expect(lan).toBeChecked()
  await expect(page.getByRole('button', { name: 'Allow network access' })).toBeVisible()
})

for (const [language, messages] of [
  ['fr-FR', fr],
  ['it-IT', it],
  ['pt-PT', pt]
] as const) {
  test(`keeps the wrapped ${language} pairing heading in view on the first Tab at 400×300 and 200% zoom`, async ({
    mainWindow,
    electronApp
  }) => {
    const page = await openPhoneRemote({ mainWindow, electronApp }, language)
    const heading = page.getByRole('heading', { level: 2, name: messages['deviceConnections.pairing.title'] })
    const method = page.getByRole('radio', { name: messages['deviceConnections.lan.title'] })
    const viewport = page.locator('[data-slot="scroll-area-viewport"]').filter({ has: heading })
    await page.getByRole('button', { name: messages['deviceConnections.guide.continue'] }).press('Enter')
    await expect(heading).toBeInViewport({ ratio: 1 })
    expect(await heading.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThan(25)
    const before = await viewport.evaluate((el) => ({ height: el.clientHeight, scrollTop: el.scrollTop }))
    expect(before.height).toBe(112)

    await page.keyboard.press('Tab')
    await expect(method).toBeFocused()
    await expect(method).toBeInViewport({ ratio: 1 })
    expect(await viewport.evaluate((el) => el.scrollTop)).toBeGreaterThanOrEqual(before.scrollTop)

    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: messages['deviceConnections.lan.enable'] })).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(method).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(
      page.getByRole('button', { name: messages['deviceConnections.guide.stepDownload'], exact: true })
    ).toBeFocused()
  })
}
