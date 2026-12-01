import type {
  LlmProvider,
  LlmRequest,
  LlmResponse,
  ProviderCapabilities,
  ProviderId,
  Region,
  TokenUsage,
} from '../types.js';

// In-memory LlmProvider for router and harness tests. It never touches the network.

export type FakeStep = { content: string; usage?: TokenUsage; model?: string } | Error;

export interface FakeLlmProvider extends LlmProvider {
  /** Requests as received, with the adapter defaults (temperature 0) applied. */
  readonly calls: LlmRequest[];
  /** Queues replies or errors, one per call. Without a queued step a call answers `{}`. */
  script(...steps: FakeStep[]): void;
}

export function createFakeProvider(options: {
  id: ProviderId;
  region: Region;
  capabilities?: ProviderCapabilities;
}): FakeLlmProvider {
  const calls: LlmRequest[] = [];
  const queue: FakeStep[] = [];

  return {
    id: options.id,
    region: options.region,
    capabilities: options.capabilities ?? { structuredOutput: 'tool-calling', seed: true },
    calls,
    script: (...steps) => void queue.push(...steps),
    async complete(request: LlmRequest): Promise<LlmResponse> {
      calls.push({ ...request, temperature: request.temperature ?? 0 });
      const step = queue.shift() ?? { content: '{}' };
      if (step instanceof Error) throw step;
      return {
        content: step.content,
        model: step.model ?? request.model,
        usage: step.usage ?? { promptTokens: null, completionTokens: null },
      };
    },
  };
}
