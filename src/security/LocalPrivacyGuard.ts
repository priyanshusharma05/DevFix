/**
 * DevFix AI Engine - Local Privacy Guard & Enterprise Encryption
 *
 * Enforces strict network isolation in Local Privacy Mode (no outbound non-localhost
 * traffic) and provides AES-256-GCM encryption for sensitive local caches,
 * embeddings, and task notes at rest.
 */

import * as crypto from 'crypto';
import { PrivacyViolationError, DevFixError } from '../core/errors';

const LOCAL_HOSTNAMES = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  '[::1]',
  '0.0.0.0',
]);

export interface PrivacyGuardOptions {
  /** Enable strict local-only mode (default: false) */
  privacyMode?: boolean;
  /** Additional local/intranet hostnames explicitly whitelisted */
  allowedHosts?: string[];
}

export class LocalPrivacyGuard {
  private privacyMode: boolean;
  private readonly allowedHosts: Set<string>;
  private readonly blockedAttempts: Array<{ url: string; timestamp: string; reason: string }> = [];

  constructor(options: PrivacyGuardOptions = {}) {
    this.privacyMode = options.privacyMode ?? false;
    this.allowedHosts = new Set([
      ...LOCAL_HOSTNAMES,
      ...(options.allowedHosts ?? []).map((h) => h.toLowerCase()),
    ]);
  }

  public isPrivacyModeEnabled(): boolean {
    return this.privacyMode;
  }

  public setPrivacyMode(enabled: boolean): void {
    this.privacyMode = enabled;
  }

  /**
   * Checks whether a URL resolves to a local/allowed host.
   */
  public isLocalUrl(rawUrl: string): boolean {
    try {
      const parsed = new URL(rawUrl);
      const hostname = parsed.hostname.toLowerCase();
      if (this.allowedHosts.has(hostname)) {
        return true;
      }
      // 127.x.x.x loopback range
      if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname)) {
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  /**
   * Asserts that an outbound request URL is permitted under current privacy settings.
   * Throws PrivacyViolationError if Privacy Mode is active and URL is external.
   */
  public assertAllowedUrl(rawUrl: string, contextLabel = 'outbound request'): void {
    if (!this.privacyMode) {
      return;
    }

    if (!this.isLocalUrl(rawUrl)) {
      const reason = `Blocked ${contextLabel} to external URL "${rawUrl}" while Local Privacy Mode is active.`;
      this.blockedAttempts.push({
        url: rawUrl,
        timestamp: new Date().toISOString(),
        reason,
      });
      throw new PrivacyViolationError(reason);
    }
  }

  /**
   * Asserts that a provider type is permitted under current privacy settings.
   */
  public assertAllowedProvider(providerType: string): void {
    if (this.privacyMode && providerType === 'cloud') {
      const reason = 'Cloud LLM provider is blocked while Local Privacy Mode is active. Use Ollama or LocalAI.';
      this.blockedAttempts.push({
        url: `provider://${providerType}`,
        timestamp: new Date().toISOString(),
        reason,
      });
      throw new PrivacyViolationError(reason);
    }
  }

  public getBlockedAttempts(): ReadonlyArray<{ url: string; timestamp: string; reason: string }> {
    return [...this.blockedAttempts];
  }

  public clearAuditLog(): void {
    this.blockedAttempts.length = 0;
  }
}

export interface EncryptedPayload {
  algorithm: 'aes-256-gcm';
  iv: string;
  salt: string;
  authTag: string;
  ciphertext: string;
  version: 1;
}

/**
 * Enterprise AES-256-GCM encryption utility for protecting local embeddings,
 * cached code context, and diagnostic task notes at rest.
 */
export class EnterpriseEncryption {
  private static readonly ALGORITHM = 'aes-256-gcm' as const;
  private static readonly KEY_LENGTH = 32;
  private static readonly IV_LENGTH = 12;
  private static readonly SALT_LENGTH = 16;

  /**
   * Derives a 256-bit key from a passphrase or hex key using scrypt.
   */
  public static deriveKey(passphrase: string, salt: Buffer): Buffer {
    if (!passphrase || passphrase.length < 8) {
      throw new DevFixError(
        'Encryption passphrase must be at least 8 characters long.',
        'INVALID_ENCRYPTION_KEY'
      );
    }
    return crypto.scryptSync(passphrase, salt, EnterpriseEncryption.KEY_LENGTH);
  }

  /**
   * Encrypts UTF-8 plaintext using AES-256-GCM.
   */
  public static encrypt(plaintext: string, passphrase: string): EncryptedPayload {
    const salt = crypto.randomBytes(EnterpriseEncryption.SALT_LENGTH);
    const key = EnterpriseEncryption.deriveKey(passphrase, salt);
    const iv = crypto.randomBytes(EnterpriseEncryption.IV_LENGTH);

    const cipher = crypto.createCipheriv(EnterpriseEncryption.ALGORITHM, key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();

    return {
      algorithm: EnterpriseEncryption.ALGORITHM,
      iv: iv.toString('base64'),
      salt: salt.toString('base64'),
      authTag: authTag.toString('base64'),
      ciphertext: encrypted.toString('base64'),
      version: 1,
    };
  }

  /**
   * Decrypts an AES-256-GCM EncryptedPayload back to UTF-8 plaintext.
   */
  public static decrypt(payload: EncryptedPayload, passphrase: string): string {
    if (!payload || payload.algorithm !== EnterpriseEncryption.ALGORITHM || payload.version !== 1) {
      throw new DevFixError('Unsupported or invalid encrypted payload format.', 'INVALID_PAYLOAD');
    }

    const salt = Buffer.from(payload.salt, 'base64');
    const key = EnterpriseEncryption.deriveKey(passphrase, salt);
    const iv = Buffer.from(payload.iv, 'base64');
    const authTag = Buffer.from(payload.authTag, 'base64');
    const ciphertext = Buffer.from(payload.ciphertext, 'base64');

    const decipher = crypto.createDecipheriv(EnterpriseEncryption.ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);

    try {
      const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      return decrypted.toString('utf8');
    } catch {
      throw new DevFixError(
        'Decryption failed: invalid passphrase or tampered payload.',
        'DECRYPTION_FAILED'
      );
    }
  }
}
