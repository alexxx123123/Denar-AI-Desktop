import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import enUS from '@renderer/i18n/locales/en-us.json'
import { DENAR_ANDROID_BUILDS_URL } from '@shared/utils/constants'

import { DeviceDownloadStep } from '../DeviceDownloadStep'

const request = vi.hoisted(() => vi.fn())
vi.mock('@cherrystudio/ui', async (importOriginal) => await importOriginal())
vi.mock('@renderer/ipc', () => ({ ipcApi: { request } }))
vi.mock('@renderer/hooks/useAppEdition', () => ({ useAppEdition: () => 'global' }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: keyof typeof enUS) => enUS[key] }) }))

describe('DeviceDownloadStep', () => {
  // #29439: at 200% zoom a non-shrinking, single-line button starts outside the scrollable viewport.
  it('allows the right-aligned pairing action to wrap within the available width', () => {
    render(<DeviceDownloadStep onContinue={vi.fn()} />)
    const button = screen.getByRole('button', { name: 'Already installed, pair device' })
    expect(button).toHaveClass('whitespace-normal', 'max-w-full', 'shrink')
    expect(button).not.toHaveClass('whitespace-nowrap')
    expect(button).not.toHaveClass('shrink-0')
    expect(button.parentElement).toHaveClass('justify-end-safe')
  })

  it('keeps the Android download actions and square QR code within a narrow column', () => {
    render(<DeviceDownloadStep onContinue={vi.fn()} />)
    for (const name of ['Android download (GitHub)', 'Copy install link']) {
      expect(screen.getByRole('button', { name })).toHaveClass('whitespace-normal', 'max-w-full', 'shrink')
    }
    expect(screen.getByTitle('Android download').closest('svg')?.parentElement?.parentElement).toHaveClass(
      'aspect-square',
      'w-[min(200px,calc(100cqh-8px))]',
      'max-w-full'
    )
    expect(screen.queryByRole('button', { name: 'Open App Store' })).not.toBeInTheDocument()
    expect(screen.queryByRole('tab')).not.toBeInTheDocument()
  })

  it('opens and copies the Denar Android build link without requesting an upstream APK', async () => {
    request.mockClear()
    const user = userEvent.setup()
    const onContinue = vi.fn()
    render(<DeviceDownloadStep onContinue={onContinue} />)
    await user.click(screen.getByRole('button', { name: 'Android download (GitHub)' }))
    expect(request).toHaveBeenCalledExactlyOnceWith('system.shell.open_external_website', DENAR_ANDROID_BUILDS_URL)
    await user.click(screen.getByRole('button', { name: 'Copy install link' }))
    expect(await navigator.clipboard.readText()).toBe(DENAR_ANDROID_BUILDS_URL)
    await user.click(screen.getByRole('button', { name: 'Already installed, pair device' }))
    expect(onContinue).toHaveBeenCalledOnce()
  })
})
