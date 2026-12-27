import { parseStandaloneArithmetic } from './denarSmartPolicy'

type Rational = { numerator: bigint; denominator: bigint }
type Part = { type: string; text?: string }

function gcd(a: bigint, b: bigint): bigint {
  a = a < 0n ? -a : a
  b = b < 0n ? -b : b
  while (b) [a, b] = [b, a % b]
  return a
}

function rational(numerator: bigint, denominator: bigint): Rational {
  const divisor = gcd(numerator, denominator)
  const sign = denominator < 0n ? -1n : 1n
  return { numerator: (numerator / divisor) * sign, denominator: (denominator / divisor) * sign }
}

function number(text: string): Rational {
  const [whole, fraction = ''] = text.split('.')
  return rational(BigInt(whole + fraction), 10n ** BigInt(fraction.length))
}

function add(a: Rational, b: Rational, subtract: boolean): Rational {
  return rational(
    a.numerator * b.denominator + (subtract ? -1n : 1n) * b.numerator * a.denominator,
    a.denominator * b.denominator
  )
}

function format(value: Rational): string {
  const { numerator, denominator } = value
  if (denominator === 1n) return numerator.toString()
  // Produce an exact decimal when short; otherwise preserve the exact fraction.
  for (let digits = 1; digits <= 18; digits++) {
    const scaled = numerator * 10n ** BigInt(digits)
    if (scaled % denominator !== 0n) continue
    const quotient = scaled / denominator
    const absolute = (quotient < 0n ? -quotient : quotient).toString().padStart(digits + 1, '0')
    return (quotient < 0n ? '-' : '') + absolute.slice(0, -digits) + '.' + absolute.slice(-digits)
  }
  return `${numerator}/${denominator} (exact fraction)`
}

/** Only the existing strict standalone arithmetic grammar is accepted, never code or contextual expressions. */
export function evaluateLocalArithmetic(parts: readonly Part[]): string | undefined {
  const parsed = parseStandaloneArithmetic(parts)
  if (!parsed) return undefined
  const { expression, currency } = parsed
  const tokens = expression.match(/\d+(?:\.\d+)?|[+−×÷*/-]/g)
  if (!tokens) return undefined
  let total = rational(0n, 1n)
  let term = number(tokens[0])
  let subtract = false
  for (let index = 1; index < tokens.length; index += 2) {
    const operator = tokens[index]
    const next = number(tokens[index + 1])
    if (operator === '*' || operator === '×') {
      term = rational(term.numerator * next.numerator, term.denominator * next.denominator)
    } else if (operator === '/' || operator === '÷') {
      if (next.numerator === 0n) return 'Division by zero is undefined.'
      term = rational(term.numerator * next.denominator, term.denominator * next.numerator)
    } else {
      total = add(total, term, subtract)
      term = next
      subtract = operator === '-' || operator === '−'
    }
  }
  const value = add(total, term, subtract)
  if (currency && (value.numerator * 100n) % value.denominator === 0n) {
    const cents = (value.numerator * 100n) / value.denominator
    const absolute = (cents < 0n ? -cents : cents).toString().padStart(3, '0')
    return (cents < 0n ? '-' : '') + currency + absolute.slice(0, -2) + '.' + absolute.slice(-2)
  }
  return (currency ?? '') + format(value)
}
