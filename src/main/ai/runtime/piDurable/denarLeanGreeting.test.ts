import { describe, expect, it } from 'vitest'

import { omitGreetingTools } from './denarLeanGreeting'

const tools = Array.from({ length: 25 }, (_, i) => ({
  type: 'function',
  function: {
    name: 'tool_' + i,
    description: 'Use this tool only for its specific purpose. '.repeat(20),
    parameters: { type: 'object', properties: { query: { type: 'string' } } }
  }
}))
const request = {
  model: 'test',
  messages: [
    { role: 'system', content: 'Existing instructions and memories' },
    { role: 'user', content: 'Hello!' }
  ],
  tools,
  tool_choice: 'auto',
  parallel_tool_calls: true
}
describe('Denar low-context greeting', () => {
  it('removes only tool schema overhead from the identical greeting request', () => {
    const next = omitGreetingTools('openai-completions', request)
    expect(next).toEqual({ model: request.model, messages: request.messages })
    expect(request.tools).toBe(tools)
    expect(JSON.stringify(next).length).toBeLessThan(JSON.stringify(request).length / 10)
  })
  it('supports text-only Responses payloads and preserves instructions', () => {
    expect(
      omitGreetingTools('openai-responses', {
        input: [{ role: 'user', type: 'message', content: [{ type: 'input_text', text: 'Hi' }] }],
        instructions: 'Keep',
        tools
      })
    ).toEqual({
      input: [{ role: 'user', type: 'message', content: [{ type: 'input_text', text: 'Hi' }] }],
      instructions: 'Keep'
    })
  })
  it.each(['Hello, search the web', 'Help', 'Hi! Read this file', 'How are you?', 'Hello\nrun a command', 'Hi @skill'])(
    'keeps full capabilities for %s',
    (text) => {
      expect(
        omitGreetingTools('openai-completions', { ...request, messages: [{ role: 'user', content: text }] })
      ).toBeUndefined()
    }
  )
  it('fails closed for attachments, history, nonstandard APIs, forced tools and continuation IDs', () => {
    for (const extra of [
      { messages: [...request.messages, { role: 'assistant', content: 'Hi' }] },
      {
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'Hello' },
              { type: 'image_url', image_url: 'image' }
            ]
          }
        ]
      },
      { tool_choice: 'required' },
      { previous_response_id: 'old' },
      { conversation: 'old' },
      { messages: [{ role: 'tool', content: 'Hello' }] },
      { messages: [{ role: 'user', content: 'Hello', tool_calls: [] }] }
    ])
      expect(omitGreetingTools('openai-completions', { ...request, ...extra })).toBeUndefined()
    expect(omitGreetingTools('anthropic-messages', request)).toBeUndefined()
  })
})
