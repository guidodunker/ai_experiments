import type { ActivationPreview, ActivationResult } from '../../src/authoring/activation.ts';
import type { AssistantReply, ChatMessage } from '../../src/authoring/assistant.ts';
import type { CheckResult } from '../../src/authoring/check.ts';
import type { SpecFile, SpecFileInfo } from '../../src/authoring/files.ts';
import type { SandboxResult } from '../../src/authoring/sandbox.ts';
import type { StoredPlan } from '../../src/plans/store.ts';
import type { SpecVersionInfo } from '../../src/spec/registry.ts';

export class ApiError extends Error {
  readonly status: number;
  readonly body: Record<string, unknown>;

  constructor(status: number, body: Record<string, unknown>) {
    super(typeof body.error === 'string' ? body.error : `HTTP ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const data: unknown = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(response.status, typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {});
  return data as T;
}

const query = (params: Record<string, string>): string => new URLSearchParams(params).toString();

export const api = {
  files: () => request<SpecFileInfo[]>('GET', '/api/files'),
  readFile: (path: string) => request<SpecFile>('GET', `/api/files/content?${query({ path })}`),
  saveFile: (path: string, source: string, baseHash: string | null) => request<SpecFile>('PUT', '/api/files/content', { path, source, baseHash }),
  runtimeSpecs: () => request<SpecVersionInfo[]>('GET', '/api/runtime/specs'),
  runtimeSource: (app: string, version: string) =>
    request<{ app: string; version: string; source: string }>('GET', `/api/runtime/specs/source?${query({ app, version })}`),
  runtimePlans: (app: string) => request<StoredPlan[]>('GET', `/api/runtime/plans?${query({ app })}`),
  check: (source: string) => request<CheckResult>('POST', '/api/check', { source }),
  chat: (messages: ChatMessage[], source: string) => request<AssistantReply>('POST', '/api/chat', { messages, source }),
  test: (source: string, operation: string) => request<SandboxResult>('POST', '/api/sandbox/test', { source, operation }),
  preview: (source: string) => request<ActivationPreview>('POST', '/api/activation/preview', { source }),
  activate: (source: string) => request<ActivationResult>('POST', '/api/activation', { source }),
};
