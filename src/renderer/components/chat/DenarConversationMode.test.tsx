import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { DenarConversationMode } from './DenarConversationMode'

const { navigate } = vi.hoisted(() => ({ navigate: vi.fn() }))
vi.mock('@renderer/services/mainWindowNavigation', () => ({ openRoute: navigate }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

describe('Denar conversation mode', () => {
  it('opens Work from Chat without modifying or sending the existing draft', () => {
    navigate.mockClear()
    render(<DenarConversationMode mode="chat" />)
    expect(screen.getByRole('button', { name: 'denar.mode.chat' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'denar.mode.chat' }))
    expect(navigate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'denar.mode.work' }))
    expect(navigate).toHaveBeenCalledWith('/app/agents')
  })
  it('opens Chat from Work, without changing agent permissions', () => {
    navigate.mockClear()
    render(<DenarConversationMode mode="work" />)
    expect(screen.getByRole('button', { name: 'denar.mode.work' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'denar.mode.chat' }))
    expect(navigate).toHaveBeenCalledWith('/app/chat')
  })
})
