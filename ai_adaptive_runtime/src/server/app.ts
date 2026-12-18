import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, isAbsolute, join, relative, resolve } from 'node:path';
import { z } from 'zod';
import { activate, previewActivation } from '../authoring/activation.ts';
import type { SpecAssistant } from '../authoring/assistant.ts';
import { checkSpec } from '../authoring/check.ts';
import { ConflictError, InvalidRequestError, NotFoundError } from '../authoring/errors.ts';
import type { SpecFiles } from '../authoring/files.ts';
import { testOperation } from '../authoring/sandbox.ts';
import { SpecError } from '../errors.ts';
import { LlmUnavailableError } from '../planner/llm.ts';
import type { Planner } from '../planner/planner.ts';
import type { Runtime } from '../runtime.ts';

export interface EditorDeps {
  files: SpecFiles;
  runtime: Runtime;
  assistant: SpecAssistant;
  planner: Planner;
  /** Gebautes Frontend; fehlt der Ordner, liefert der Server nur die API. */
  staticDir?: string | undefined;
}

const MAX_BODY_BYTES = 2_000_000;
const NOT_FOUND = Symbol('not found');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const SourceBody = z.object({ source: z.string() });
const SaveBody = z.object({ path: z.string(), source: z.string(), baseHash: z.string().nullable().optional() });
const ChatBody = z.object({
  messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string() })).min(1),
  source: z.string(),
});
const TestBody = z.object({ source: z.string(), operation: z.string().min(1) });

export function createEditorServer(deps: EditorDeps): Server {
  return createServer((request, response) => {
    handle(deps, request, response).catch((error: unknown) => {
      const { status, body } = failure(error);
      sendJson(response, status, body);
    });
  });
}

async function handle(deps: EditorDeps, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const method = request.method ?? 'GET';
  const url = new URL(request.url ?? '/', 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    const result = await route(deps, method, url, request);
    if (result === NOT_FOUND) throw new NotFoundError(`${method} ${url.pathname} gibt es nicht`);
    sendJson(response, 200, result);
    return;
  }
  if (method === 'GET' && deps.staticDir !== undefined && serveStatic(deps.staticDir, url.pathname, response)) return;
  throw new NotFoundError(`${url.pathname} nicht gefunden`);
}

async function route(deps: EditorDeps, method: string, url: URL, request: IncomingMessage): Promise<unknown> {
  switch (`${method} ${url.pathname}`) {
    case 'GET /api/files':
      return deps.files.list();
    case 'GET /api/files/content':
      return deps.files.read(query(url, 'path'));
    case 'PUT /api/files/content': {
      const body = input(SaveBody, await readJson(request));
      return deps.files.write(body.path, body.source, body.baseHash ?? null);
    }
    case 'GET /api/runtime/specs':
      return deps.runtime.specs.versions();
    case 'GET /api/runtime/specs/source': {
      const app = query(url, 'app');
      const version = query(url, 'version');
      const source = deps.runtime.specs.source(app, version);
      if (source === undefined) throw new NotFoundError(`${app} ${version} ist in der Runtime nicht gespeichert`);
      return { app, version, source };
    }
    case 'GET /api/runtime/plans':
      return deps.runtime.plans.list(query(url, 'app'));
    case 'POST /api/check':
      return checkSpec(input(SourceBody, await readJson(request)).source);
    case 'POST /api/chat': {
      const body = input(ChatBody, await readJson(request));
      return deps.assistant.reply(body.messages, body.source);
    }
    case 'POST /api/sandbox/test': {
      const body = input(TestBody, await readJson(request));
      return testOperation(deps.planner, body.source, body.operation);
    }
    case 'POST /api/activation/preview':
      return previewActivation(deps.runtime, input(SourceBody, await readJson(request)).source);
    case 'POST /api/activation':
      return activate(deps.runtime, input(SourceBody, await readJson(request)).source);
    default:
      return NOT_FOUND;
  }
}

function query(url: URL, name: string): string {
  const value = url.searchParams.get(name);
  if (!value) throw new InvalidRequestError(`Parameter ${name} fehlt`);
  return value;
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > MAX_BODY_BYTES) throw new InvalidRequestError('Anfrage zu groß');
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new InvalidRequestError('Anfrage ist kein JSON');
  }
}

function input<T>(schema: z.ZodType<T>, data: unknown): T {
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw new InvalidRequestError(`Anfrage ungültig:\n${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

function failure(error: unknown): { status: number; body: Record<string, unknown> } {
  if (error instanceof ConflictError) return { status: 409, body: { error: error.message, currentHash: error.currentHash } };
  if (error instanceof NotFoundError) return { status: 404, body: { error: error.message } };
  if (error instanceof SpecError) return { status: 400, body: { error: error.message, details: error.details } };
  if (error instanceof InvalidRequestError) return { status: 400, body: { error: error.message } };
  if (error instanceof LlmUnavailableError) return { status: 502, body: { error: error.message } };
  return { status: 500, body: { error: (error as Error).message } };
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

/** Liefert eine Datei des gebauten Frontends; unbekannte Pfade bekommen index.html, damit das Frontend selbst routet. */
function serveStatic(staticDir: string, pathname: string, response: ServerResponse): boolean {
  const root = resolve(staticDir);
  const index = join(root, 'index.html');
  if (!existsSync(index)) return false;
  let file = index;
  try {
    const candidate = resolve(root, `.${decodeURIComponent(pathname)}`);
    const rel = relative(root, candidate);
    if (!rel.startsWith('..') && !isAbsolute(rel) && existsSync(candidate) && statSync(candidate).isFile()) file = candidate;
  } catch {
    file = index;
  }
  response.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
  response.end(readFileSync(file));
  return true;
}
