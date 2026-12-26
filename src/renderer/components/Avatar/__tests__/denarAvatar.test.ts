import { describe, expect, it } from 'vitest'

import mascot from '@renderer/assets/images/logo.png'
import { denarAvatar } from '@renderer/components/Avatar/denarAvatar'

describe('Denar default avatar presentation', () => {
  it('brands the stock assistant without changing other saved avatar choices', () => {
    expect(denarAvatar('Denar', '🤖')).toBe(mascot)
    expect(denarAvatar('Denar Assistant', '🤖')).toBe(mascot)
    expect(denarAvatar('Denar 助手', '🤖')).toBe(mascot)
    expect(denarAvatar('My assistant', '🤖')).toBe('🤖')
    expect(denarAvatar('Denar', '🐱')).toBe('🐱')
    expect(denarAvatar('Denar', 'file:///custom.png')).toBe('file:///custom.png')
    expect(denarAvatar('Denar', 'cherry-ip:fox')).toBe('cherry-ip:fox')
  })
})
