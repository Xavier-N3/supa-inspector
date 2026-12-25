import type { CapturedEntry, SupabaseInfo } from './types';

export interface RedactionContext { flags: Record<string, boolean>; count: number }

export interface AgentCore {
  REDACTED: string;
  newCtx(): RedactionContext;
  isSensitiveKey(key: string): boolean;
  scrubString(s: string, ctx?: RedactionContext): string;
  redactJson<T = unknown>(v: T, ctx?: RedactionContext): unknown;
  redactHeaders(h: Record<string, string> | null | undefined, ctx?: RedactionContext): Record<string, string>;
  redactUrl(url: string, ctx?: RedactionContext): string;
  redactBody(body: string | null | undefined, contentType?: string, ctx?: RedactionContext): string | null;
  truncate(text: string | null, max?: number): { text: string | null; truncated: boolean; size: number };
  classify(url: string): SupabaseInfo | null;
  sanitizeEntry(e: unknown, opts?: { maxBody?: number }): CapturedEntry;
  describeJwt(jwt: string, ctx?: RedactionContext): string;
}

export function createAgentCore(): AgentCore;
