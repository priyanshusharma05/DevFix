import { expect } from 'chai';
import {
  CloudLLMProvider,
  AuthenticationError,
  RateLimitError,
  MalformedResponseError,
  PrivacyViolationError,
  LocalPrivacyGuard,
} from '../../src';

describe('Phase 2: CloudLLMProvider', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('completes a chat request using OpenAI-compatible payload', async () => {
    let capturedHeaders: Record<string, string> | undefined;
    let capturedBody: Record<string, unknown> | undefined;

    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      capturedHeaders = init?.headers as Record<string, string>;
      capturedBody = JSON.parse(String(init?.body));
      return new Response(
        JSON.stringify({
          id: 'chatcmpl-1',
          object: 'chat.completion',
          created: 1700000000,
          model: 'gpt-4o',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: '{"status":"success","diff":""}' },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 15, completion_tokens: 25, total_tokens: 40 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const provider = new CloudLLMProvider({
      model: 'gpt-4o',
      apiKey: 'sk-test-1234567890abcdef1234567890',
      temperature: 0.1,
    });

    const response = await provider.complete({
      messages: [{ role: 'user', content: 'Fix bug' }],
      responseFormat: 'json_object',
    });

    expect(response.content).to.include('success');
    expect(response.model).to.equal('gpt-4o');
    expect(response.usage?.totalTokens).to.equal(40);
    expect(capturedHeaders?.Authorization).to.include('Bearer sk-test-');
    expect(capturedBody?.response_format).to.deep.equal({ type: 'json_object' });
  });

  it('normalizes HTTP 401 into AuthenticationError without retrying', async () => {
    let callCount = 0;
    globalThis.fetch = (async () => {
      callCount++;
      return new Response('Unauthorized', { status: 401 });
    }) as typeof fetch;

    const provider = new CloudLLMProvider({
      model: 'gpt-4o',
      apiKey: 'bad-key',
      maxRetries: 3,
    });

    try {
      await provider.complete({ messages: [{ role: 'user', content: 'Hi' }] });
      expect.fail('Expected AuthenticationError');
    } catch (err) {
      expect(err).to.be.instanceOf(AuthenticationError);
      expect(callCount).to.equal(1);
    }
  });

  it('retries transient 500 errors and recovers on later attempt', async () => {
    let attempts = 0;
    globalThis.fetch = (async () => {
      attempts++;
      if (attempts < 2) {
        return new Response('Internal Server Error', { status: 500 });
      }
      return new Response(
        JSON.stringify({
          id: 'chatcmpl-2',
          object: 'chat.completion',
          created: 1700000000,
          model: 'gpt-4o',
          choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
        }),
        { status: 200 }
      );
    }) as typeof fetch;

    const provider = new CloudLLMProvider({
      model: 'gpt-4o',
      maxRetries: 2,
      initialBackoffMs: 5,
      maxBackoffMs: 10,
    });

    const res = await provider.complete({ messages: [{ role: 'user', content: 'Test' }] });
    expect(attempts).to.equal(2);
    expect(res.content).to.equal('ok');
  });

  it('throws RateLimitError after exhausting 429 retries', async () => {
    globalThis.fetch = (async () => {
      return new Response('Too Many Requests', {
        status: 429,
        headers: { 'retry-after': '1' },
      });
    }) as typeof fetch;

    const provider = new CloudLLMProvider({
      model: 'gpt-4o',
      maxRetries: 1,
      initialBackoffMs: 5,
    });

    try {
      await provider.complete({ messages: [{ role: 'user', content: 'Test' }] });
      expect.fail('Expected RateLimitError');
    } catch (err) {
      expect(err).to.be.instanceOf(RateLimitError);
    }
  });

  it('throws MalformedResponseError when choices array is empty', async () => {
    globalThis.fetch = (async () => {
      return new Response(JSON.stringify({ id: 'x', choices: [] }), { status: 200 });
    }) as typeof fetch;

    const provider = new CloudLLMProvider({ model: 'gpt-4o' });
    try {
      await provider.complete({ messages: [{ role: 'user', content: 'Test' }] });
      expect.fail('Expected MalformedResponseError');
    } catch (err) {
      expect(err).to.be.instanceOf(MalformedResponseError);
    }
  });

  it('blocks outbound Cloud requests when LocalPrivacyGuard is active', async () => {
    const guard = new LocalPrivacyGuard({ privacyMode: true });
    const provider = new CloudLLMProvider({
      model: 'gpt-4o',
      privacyGuard: guard,
    });

    try {
      await provider.complete({ messages: [{ role: 'user', content: 'Leak check' }] });
      expect.fail('Expected PrivacyViolationError');
    } catch (err) {
      expect(err).to.be.instanceOf(PrivacyViolationError);
    }
  });
});
