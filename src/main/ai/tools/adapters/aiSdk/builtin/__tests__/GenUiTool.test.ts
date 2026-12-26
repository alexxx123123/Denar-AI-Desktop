import { asSchema, type ToolExecutionOptions } from 'ai'
import { describe, expect, it } from 'vitest'

import { createGenUiToolEntry } from '../GenUiTool'

const options = { toolCallId: 'call-1', messages: [] } as ToolExecutionOptions
const { tool } = createGenUiToolEntry()

describe('render_ui (Assistant)', () => {
  // Catches a broken structure reported as rendered, which leaves the model unaware that the UI is missing.
  it('fails with the structural issues so the model can call again', async () => {
    const elements = [{ id: 'root', type: 'Stack', props: {}, children: ['missing'] }]
    await expect(tool.execute!({ elements }, options)).rejects.toThrow(/call render_ui again:\n- .*"missing"/)
  })

  // Catches a file path reported as rendered where no workspace can resolve it.
  it('refuses a picture from a file path but takes one from a URL', async () => {
    const picture = (src: string) => ({ elements: [{ id: 'p', type: 'Image', props: { src, alt: 'Chart' } }] })
    await expect(tool.execute!(picture('out/chart.png'), options)).rejects.toThrow(/"p" src is a file path/)
    await expect(tool.execute!(picture('https://example.com/chart.png'), options)).resolves.toBeDefined()
  })

  it('reports missing children and invalid sources in order before unsupported files', async () => {
    const elements = [
      { id: 'local', type: 'Image', props: { src: 'out/map.png', alt: 'Map' } },
      { id: 'file', type: 'Image', props: { src: 'file:///tmp/a.png', alt: 'File' } },
      { id: 'data', type: 'Image', props: { src: 'data:image/png;base64,AAAA', alt: 'Data' } },
      { id: 'network', type: 'Image', props: { src: '\\\\host\\share\\a.png', alt: 'Network' } },
      { id: 'group', type: 'Stack', props: {}, children: ['missing'] }
    ]
    const expected = [
      'The UI was not rendered. Fix these issues and call render_ui again:',
      '- Element "group" lists missing child "missing".',
      '- Image "file" src must be an http(s) URL or the path of a local image file.',
      '- Image "data" src must be an http(s) URL or the path of a local image file.',
      '- Image "network" src must be an http(s) URL or the path of a local image file.',
      '- Image "local" src is a file path, which this conversation cannot show; use an http(s) URL or leave the Image out.'
    ].join('\n')
    await expect(tool.execute!({ elements }, options)).rejects.toThrow(new Error(expected))
  })

  it('tells the model the UI is visible instead of echoing it back', async () => {
    const input = { elements: [{ id: 't', type: 'Text', props: { text: 'Hi' } }] }
    const output = await tool.execute!(input, options)
    expect(await tool.toModelOutput!({ toolCallId: 'call-1', input, output })).toEqual({
      type: 'text',
      value: expect.stringContaining('The UI is now visible to the user.')
    })
  })
})

describe('Denar compact visual tool', () => {
  it('reduces real schema cost and rejects advanced component writes while full mode remains intact', async () => {
    const full = createGenUiToolEntry().tool
    const compact = createGenUiToolEntry('compact').tool
    const { countTokens } = await import('gpt-tokenizer/encoding/o200k_base')
    const size = async (entry: typeof full) =>
      countTokens(
        JSON.stringify({
          description: entry.description,
          parameters: await asSchema(entry.inputSchema).jsonSchema
        })
      )
    const fullTokens = await size(full)
    const compactTokens = await size(compact)
    console.info('Denar visual schema: full=%d compact=%d estimated tokens', fullTokens, compactTokens)
    expect(compactTokens).toBeLessThan(fullTokens * 0.8)
    const visual = { elements: [{ id: 'label', type: 'Text', props: { text: 'Result' } }] }
    const picture = {
      elements: [{ id: 'pic', type: 'Image', props: { src: 'https://example.com/chart.png', alt: 'Chart' } }]
    }
    const advanced = {
      elements: [{ id: 'action', type: 'Button', props: { label: 'Continue', message: 'Continue with the example' } }]
    }
    await expect(compact.execute!(visual, options)).resolves.toBeDefined()
    await expect(compact.execute!(picture, options)).resolves.toBeDefined()
    await expect(compact.execute!(advanced, options)).rejects.toThrow('compact visual components')
    await expect(full.execute!(advanced, options)).resolves.toBeDefined()
  })
})
