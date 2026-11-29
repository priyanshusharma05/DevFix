import { expect } from 'chai';
import {
  OllamaProvider,
  LocalAIProvider,
  ProviderFactory,
  LocalPrivacyGuard,
  EnterpriseEncryption,
  PrivacyViolationError,
  ProviderError,
  DevFixError,
} from '../../src';

describe('Phase 9: Local Providers, Privacy Guard & Enterprise Encryption', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('OllamaProvider executes /api/chat locally and maps token counts', async () => {
    let calledUrl = '';
    globalThis.fetch = (async (url: unknown) => {
      calledUrl = String(url);
      return new Response(
        JSON.stringify({
          model: 'qwen2.5-coder:7b',
          created_at: '2026-11-29T00:00:00Z',
          message: { role: 'assistant', content: '{"status":"success","diff":""}' },
          done: true,
          prompt_eval_count: 22,
          eval_count: 18,
        }),
        { status: 200 }
      );
    }) as typeof fetch;

    const ollama = new OllamaProvider({ model: 'qwen2.5-coder:7b' });
    const res = await ollama.complete({
      messages: [{ role: 'user', content: 'Fix bug' }],
      responseFormat: 'json_object',
    });

    expect(calledUrl).to.equal('http://localhost:11434/api/chat');
    expect(res.provider).to.equal('ollama');
    expect(res.usage?.totalTokens).to.equal(40);
  });

  it('LocalAIProvider executes OpenAI-compatible local /chat/completions', async () => {
    let calledUrl = '';
    globalThis.fetch = (async (url: unknown) => {
      calledUrl = String(url);
      return new Response(
        JSON.stringify({
          id: 'local-1',
          object: 'chat.completion',
          created: 1700000000,
          model: 'codellama',
          choices: [{ index: 0, message: { role: 'assistant', content: 'fixed' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        }),
        { status: 200 }
      );
    }) as typeof fetch;

    const localAI = new LocalAIProvider({ model: 'codellama' });
    const res = await localAI.complete({ messages: [{ role: 'user', content: 'Hi' }] });

    expect(calledUrl).to.equal('http://localhost:8080/v1/chat/completions');
    expect(res.provider).to.equal('localai');
    expect(res.content).to.equal('fixed');
  });

  it('LocalPrivacyGuard blocks external hosts and records audit entries', () => {
    const guard = new LocalPrivacyGuard({ privacyMode: true });
    expect(guard.isLocalUrl('http://localhost:11434/api/chat')).to.be.true;
    expect(guard.isLocalUrl('http://127.0.0.1:8080/v1')).to.be.true;
    expect(guard.isLocalUrl('https://api.openai.com/v1')).to.be.false;

    expect(() => guard.assertAllowedUrl('https://api.anthropic.com/v1')).to.throw(PrivacyViolationError);
    expect(guard.getBlockedAttempts()).to.have.lengthOf(1);
  });

  it('OllamaProvider rejects remote non-localhost URLs under Privacy Mode', async () => {
    const ollama = new OllamaProvider({
      model: 'llama3',
      ollamaBaseUrl: 'https://remote-llm.example.com',
    });

    try {
      await ollama.complete({ messages: [{ role: 'user', content: 'Test' }] });
      expect.fail('Expected PrivacyViolationError');
    } catch (err) {
      expect(err).to.be.instanceOf(PrivacyViolationError);
    }
  });

  it('OllamaProvider surfaces clear error on ECONNREFUSED', async () => {
    globalThis.fetch = (async () => {
      throw new Error('connect ECONNREFUSED 127.0.0.1:11434');
    }) as typeof fetch;

    const ollama = new OllamaProvider({ model: 'llama3' });
    try {
      await ollama.complete({ messages: [{ role: 'user', content: 'Test' }] });
      expect.fail('Expected ProviderError');
    } catch (err) {
      expect(err).to.be.instanceOf(ProviderError);
      expect((err as ProviderError).message).to.include('ollama serve');
    }
  });

  it('ProviderFactory prevents cloud instantiation when privacyMode is enabled', () => {
    const factory = new ProviderFactory({ privacyMode: true });
    expect(factory.getAllowedProviders()).to.not.include('cloud');
    expect(() => factory.getProvider('cloud', { model: 'gpt-4o' })).to.throw(PrivacyViolationError);

    const local = factory.getProvider('ollama', { model: 'llama3' });
    expect(local.providerType).to.equal('ollama');
  });

  it('EnterpriseEncryption encrypts and decrypts payloads with AES-256-GCM and rejects tampering', () => {
    const secret = 'proprietary source code with api keys';
    const passphrase = 'enterprise-strong-passphrase';
    const encrypted = EnterpriseEncryption.encrypt(secret, passphrase);

    expect(encrypted.algorithm).to.equal('aes-256-gcm');
    expect(encrypted.ciphertext).to.not.include('proprietary');

    const decrypted = EnterpriseEncryption.decrypt(encrypted, passphrase);
    expect(decrypted).to.equal(secret);

    expect(() => EnterpriseEncryption.decrypt(encrypted, 'wrong-passphrase')).to.throw(DevFixError);
  });
});
