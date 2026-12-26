import { defineProvider } from './types'

export default defineProvider({
  id: 'apiko',
  name: 'APIKO',
  availableInEditions: ['global', 'cn'],
  defaultChatEndpoint: 'openai-responses',
  endpointConfigs: {
    'openai-chat-completions': {
      adapterFamily: 'openai-compatible',
      baseUrl: 'https://api.apiko.app/v1',
      reasoningFormat: { type: 'openai-chat' }
    },
    'openai-responses': {
      adapterFamily: 'openai',
      baseUrl: 'https://api.apiko.app/v1',
      reasoningFormat: { type: 'openai-responses' }
    }
  },
  metadata: {
    website: {
      official: 'https://apiko.app/',
      models: 'https://apiko.app/models/gpt-6.2-sol'
    }
  }
})
