import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DenarDraftCard } from '../DenarDraftCard'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

describe('Denar editable draft', () => {
  afterEach(() => vi.restoreAllMocks())

  it('copies the locally edited plain-text draft and can restore the original', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    try {
      render(<DenarDraftCard source="Hello John" />)
      const field = screen.getByRole('textbox', { name: 'denar.draft.title' })
      fireEvent.change(field, { target: { value: 'Hello Alex' } })
      fireEvent.click(screen.getByRole('button', { name: 'denar.draft.copy' }))
      await waitFor(() => expect(writeText).toHaveBeenCalledWith('Hello Alex'))
      expect(screen.getByRole('status')).toHaveTextContent('denar.draft.copied')
      fireEvent.click(screen.getByRole('button', { name: 'denar.draft.reset' }))
      expect(field).toHaveValue('Hello John')
    } finally {
      if (original) Object.defineProperty(navigator, 'clipboard', original)
      else Reflect.deleteProperty(navigator, 'clipboard')
    }
  })
})
