// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  health: vi.fn(),
  chat: vi.fn(),
}))
vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    messages = { create: mocks.create }
  },
}))
vi.mock('@/lib/db/client', () => ({ sql: vi.fn().mockResolvedValue([]) }))
vi.mock('@/lib/ai-agents/verification-events', () => ({
  emitVerificationEvent: vi.fn().mockResolvedValue(undefined),
  emitProgress: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@/lib/ai-agents/ollama-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai-agents/ollama-client')>()),
  ollamaHealthCheck: mocks.health,
  ollamaChat: mocks.chat,
}))

import { VerificationAgent } from '@/lib/ai-agents/verification-agent'

type ContentCheck = (suggestion: object, content: string) => Promise<unknown>
const suggestion = { id: 's1', name: 'Help Center', category: 'housing', description: 'Shelter' }

describe('listing verification AI never falls back to a paid API', () => {
  beforeEach(() => vi.clearAllMocks())

  it('refuses instead of calling Anthropic when local Ollama is unavailable', async () => {
    mocks.health.mockResolvedValue({ available: false })
    const agent = new VerificationAgent() as unknown as { verifyWebsiteContentWithAI: ContentCheck }
    await expect(
      agent.verifyWebsiteContentWithAI(suggestion, 'Help Center shelter')
    ).rejects.toThrow(/no paid fallback/i)
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('refuses instead of calling Anthropic when the local model errors', async () => {
    mocks.health.mockResolvedValue({ available: true })
    mocks.chat.mockRejectedValue(new Error('model timeout'))
    const agent = new VerificationAgent() as unknown as { verifyWebsiteContentWithAI: ContentCheck }
    await expect(
      agent.verifyWebsiteContentWithAI(suggestion, 'Help Center shelter')
    ).rejects.toThrow(/no paid fallback/i)
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('still uses the free local model when it works', async () => {
    mocks.health.mockResolvedValue({ available: true })
    mocks.chat.mockResolvedValue({
      content: '{"pass": true, "confidence": 0.9, "evidence": "Name matches"}',
      evalTokens: 12,
    })
    const agent = new VerificationAgent() as unknown as { verifyWebsiteContentWithAI: ContentCheck }
    await expect(
      agent.verifyWebsiteContentWithAI(suggestion, 'Help Center shelter')
    ).resolves.toMatchObject({
      pass: true,
      cost_usd: 0,
    })
    expect(mocks.create).not.toHaveBeenCalled()
  })
})
