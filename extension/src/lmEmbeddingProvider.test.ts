import { beforeEach, describe, expect, it, vi } from 'vitest';

const selectChatModels = vi.fn();
const userMessage = vi.fn((content: string) => ({ role: 'user', content }));
const token = {};
const CancellationTokenSource = vi.fn(() => ({ token }));

vi.mock('vscode', () => ({
  lm: {
    selectChatModels,
  },
  LanguageModelChatMessage: {
    User: userMessage,
  },
  CancellationTokenSource,
}));

describe('VsCodeLmEmbeddingProvider', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    selectChatModels.mockResolvedValue([]);
  });

  it('reports the first available prioritized VS Code language model vendor', async () => {
    selectChatModels.mockImplementation(async (selector?: { vendor?: string }) => (
      selector?.vendor === 'openai' ? [{ vendor: 'openai' }] : []
    ));

    const { isVsCodeLmAvailable } = await import('./lmEmbeddingProvider.js');

    await expect(isVsCodeLmAvailable()).resolves.toBe('openai');
    expect(selectChatModels).toHaveBeenCalledWith({ vendor: 'copilot' });
    expect(selectChatModels).toHaveBeenCalledWith({ vendor: 'anthropic' });
    expect(selectChatModels).toHaveBeenCalledWith({ vendor: 'openai' });
  });

  it('falls back to hash embeddings when no VS Code language model is available', async () => {
    const { VsCodeLmEmbeddingProvider } = await import('./lmEmbeddingProvider.js');
    const provider = new VsCodeLmEmbeddingProvider();

    const vectors = await provider.embedBatch(['alpha beta gamma', 'alpha beta gamma']);

    expect(vectors).toHaveLength(2);
    expect(vectors[0]).toBeInstanceOf(Float32Array);
    expect(vectors[0]).toHaveLength(384);
    expect(Array.from(vectors[0])).toEqual(Array.from(vectors[1]));
    expect(vectorLength(vectors[0])).toBeCloseTo(1, 5);
  });

  it('uses available language model output to build deterministic embeddings', async () => {
    const sendRequest = vi.fn().mockResolvedValue({
      text: streamChunks(['search, indexing', ', retrieval']),
    });
    selectChatModels.mockImplementation(async (selector?: { vendor?: string }) => (
      selector?.vendor === 'copilot' ? [{ vendor: 'copilot', sendRequest }] : []
    ));

    const { VsCodeLmEmbeddingProvider } = await import('./lmEmbeddingProvider.js');
    const provider = new VsCodeLmEmbeddingProvider();

    const [vector] = await provider.embedBatch(['find relevant skills by semantic query']);

    expect(sendRequest).toHaveBeenCalledTimes(1);
    expect(userMessage).toHaveBeenCalledWith(expect.stringContaining('find relevant skills'));
    expect(vector).toHaveLength(384);
    expect(vectorLength(vector)).toBeCloseTo(1, 5);
  });
});

async function* streamChunks(chunks: string[]): AsyncIterable<string> {
  for (const chunk of chunks) {
    yield chunk;
  }
}

function vectorLength(vector: Float32Array): number {
  return Math.sqrt(Array.from(vector).reduce((sum, value) => sum + value * value, 0));
}
