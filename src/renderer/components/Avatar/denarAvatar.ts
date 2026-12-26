import mascot from '@renderer/assets/images/logo.png'

/** Replace only the stock Denar robot glyph at presentation time. */
export function denarAvatar(name: string | null | undefined, avatar: string | null | undefined) {
  return ['Denar', 'Denar 助手', 'Denar Assistant'].includes(name ?? '') && avatar === '🤖' ? mascot : avatar
}
