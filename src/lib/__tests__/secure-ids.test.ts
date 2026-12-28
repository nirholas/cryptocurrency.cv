/**
 * Credentials and access-gating ids must come from the platform CSPRNG.
 *
 * Math.random() is not a CSPRNG: its output can be reconstructed from a few
 * observed values. These tests make Math.random() throw, so any secret or
 * capability id still derived from it fails loudly, and assert the shape of
 * what the CSPRNG paths produce.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerInstitution, registerResearcher } from '@/lib/academic-access';
import { createExportJob } from '@/lib/data-export';
import { generateConversationId } from '@/lib/rag/conversation-memory';
import { buildMppChallenge } from '@/lib/x402/payment-required';

beforeEach(() => {
  vi.spyOn(Math, 'random').mockImplementation(() => {
    throw new Error('Math.random() must not be used for secrets or access-gating ids');
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('academic API keys', () => {
  it('carries 256 bits from the CSPRNG and is unique per researcher', async () => {
    const domain = `uni-${crypto.randomUUID()}.example.edu`;
    const institution = registerInstitution('Example University', 'university', 'US', [domain], {});
    const a = await registerResearcher(`a@${domain}`, 'A', 'PhD', institution.institutionId);
    const b = await registerResearcher(`b@${domain}`, 'B', 'PhD', institution.institutionId);

    expect(a.apiKey).toMatch(/^acad_[0-9a-f]{64}$/);
    expect(b.apiKey).toMatch(/^acad_[0-9a-f]{64}$/);
    expect(a.apiKey).not.toBe(b.apiKey);
  });
});

describe('export job ids', () => {
  it('are unguessable UUIDs, not a timestamp plus Math.random', async () => {
    const { id } = await createExportJob({ format: 'json' });
    expect(id).toMatch(/^export_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('anonymous conversation ids', () => {
  it('are unguessable so one visitor cannot read another visitor\'s chat memory', () => {
    const id = generateConversationId();
    expect(id).toMatch(/^anon:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(generateConversationId()).not.toBe(id);
  });

  it('still derives stable ids from a session or user', () => {
    expect(generateConversationId('s1')).toBe('session:s1');
    expect(generateConversationId(undefined, 'u1')).toBe('user:u1');
  });
});

describe('MPP challenge ids', () => {
  it('are unguessable and unique per challenge', () => {
    const idOf = (header: string) => /id="([^"]+)"/.exec(header)?.[1] ?? '';
    const first = idOf(buildMppChallenge('/api/x', '1000', 'https://example.test'));
    const second = idOf(buildMppChallenge('/api/x', '1000', 'https://example.test'));
    expect(first).toMatch(/^ch_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(second).not.toBe(first);
  });
});
