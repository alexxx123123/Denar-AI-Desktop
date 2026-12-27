import { describe, expect, it } from 'vitest'

import { evaluateLocalArithmetic } from '../denarLocalArithmetic'

const calculate = (text: string) => evaluateLocalArithmetic([{ type: 'text', text }])

describe('Denar local arithmetic', () => {
  it.each([
    ['Calculate 2 + 3 * 4', '14'],
    ['what is 0.1 + 0.2?', '0.3'],
    ['10 / 4 / 2', '1.25'],
    ['2 − 8 × 3', '-22'],
    ['1 ÷ 3', '1/3 (exact fraction)'],
    ['9007199254740993 + 1', '9007199254740994'],
    ['1 / 0', 'Division by zero is undefined.']
  ])('calculates %s exactly', (prompt, expected) => expect(calculate(prompt)).toBe(expected))

  it.each([
    'Calculate 2 + 3 and email me',
    'calculate 1 + previous answer',
    '2 ** 3',
    '2 + (3 * 4)',
    '2 + -3',
    '1e3 + 2',
    '1 + 2; alert(1)',
    '1'.repeat(99) + ' + 2'
  ])('leaves unsupported or contextual input to the normal path: %s', (prompt) => {
    expect(calculate(prompt)).toBeUndefined()
  })

  it('does not bypass attachments or multiple parts', () => {
    expect(evaluateLocalArithmetic([{ type: 'text', text: '2 + 3' }, { type: 'file' }])).toBeUndefined()
  })
})
