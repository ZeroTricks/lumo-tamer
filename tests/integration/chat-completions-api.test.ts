/**
 * Integration tests for /v1/chat/completions endpoint
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createTestServer, parseSSEEvents, type TestServer } from '../helpers/test-server.js';
import { getCustomToolsConfig } from '../../src/app/config.js';

/** POST /v1/chat/completions with JSON body, returning the raw Response. */
function postChat(ts: TestServer, body: Record<string, unknown>): Promise<Response> {
  return fetch(`${ts.baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const userMessage = (content: string) => [{ role: 'user', content }];

let ts: TestServer;

beforeAll(async () => {
  ts = await createTestServer('success');
});

afterAll(async () => {
  await ts.close();
});

describe('/v1/chat/completions', () => {
  describe('non-streaming', () => {
    it('returns chat.completion object', async () => {
      const res = await postChat(ts, {
        model: 'lumo',
        messages: userMessage('Hello'),
        stream: false,
      });

      expect(res.status).toBe(200);
      const body = await res.json();

      expect(body.object).toBe('chat.completion');
      expect(body.id).toMatch(/^chatcmpl-/);
      expect(body.choices).toHaveLength(1);
      expect(body.choices[0].finish_reason).toBe('stop');
      expect(body.choices[0].message.role).toBe('assistant');
      expect(body.choices[0].message.content.length).toBeGreaterThan(0);
    });

    it('response contains mock text', async () => {
      const res = await postChat(ts, {
        model: 'lumo',
        messages: userMessage('Tell me a joke'),
        stream: false,
      });

      const body = await res.json();
      expect(body.choices[0].message.content).toContain('Mocked');
    });

    it('returns OpenAI-style 400 for missing messages', async () => {
      const res = await postChat(ts, { model: 'lumo', stream: false });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error.type).toBe('invalid_request_error');
      expect(body.error.param).toBe('messages');
      expect(body.error.code).toBe('missing_messages');
    });

    it('returns OpenAI-style 400 for messages without user role', async () => {
      const res = await postChat(ts, {
        model: 'lumo',
        messages: [{ role: 'system', content: 'You are helpful' }],
        stream: false,
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error.type).toBe('invalid_request_error');
      expect(body.error.param).toBe('messages');
      expect(body.error.code).toBe('missing_user_message');
    });
  });

  describe('streaming', () => {
    it('returns SSE chunks ending with [DONE]', async () => {
      const res = await postChat(ts, {
        model: 'lumo',
        messages: userMessage('Hello'),
        stream: true,
      });

      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('text/event-stream');

      const text = await res.text();
      expect(text).toContain('data: [DONE]');
    });

    it('chunks have chat.completion.chunk object type', async () => {
      const res = await postChat(ts, {
        model: 'lumo',
        messages: userMessage('Hello'),
        stream: true,
      });

      const text = await res.text();
      const events = parseSSEEvents(text);
      const jsonEvents = events.filter(e => typeof e.data === 'object');

      expect(jsonEvents.length).toBeGreaterThan(0);

      for (const event of jsonEvents) {
        expect((event.data as any).object).toBe('chat.completion.chunk');
      }
    });

    it('final chunk has finish_reason stop', async () => {
      const res = await postChat(ts, {
        model: 'lumo',
        messages: userMessage('Hello'),
        stream: true,
      });

      const text = await res.text();
      const events = parseSSEEvents(text);
      const jsonEvents = events.filter(e => typeof e.data === 'object');

      // Last JSON event should have finish_reason: 'stop'
      const lastEvent = jsonEvents[jsonEvents.length - 1];
      expect((lastEvent.data as any).choices[0].finish_reason).toBe('stop');
    });
  });

  describe('misroutedToolCall scenario (bounce)', () => {
    let nativeTs: TestServer;
    const dummyTools = [{ type: 'function', function: { name: 'GetLiveContext', parameters: {} } }];

    beforeAll(async () => {
      nativeTs = await createTestServer('misroutedToolCall');
      (getCustomToolsConfig() as any).enabled = true;
    });
    afterAll(async () => {
      (getCustomToolsConfig() as any).enabled = false;
      await nativeTs.close();
    });

    it('non-streaming: bounces misrouted call and returns tool_calls from text detection', async () => {
      const res = await postChat(nativeTs, {
        model: 'lumo',
        messages: userMessage('Hello'),
        stream: false,
        tools: dummyTools,
      });

      expect(res.status).toBe(200);
      const body = await res.json();

      expect(body.object).toBe('chat.completion');
      expect(body.choices).toHaveLength(1);

      // Should have tool_calls for GetLiveContext (detected from bounce response text)
      const choice = body.choices[0];
      expect(choice.finish_reason).toBe('tool_calls');
      expect(choice.message.tool_calls).toBeDefined();
      expect(choice.message.tool_calls.length).toBeGreaterThanOrEqual(1);
      expect(choice.message.tool_calls[0].function.name).toBe('GetLiveContext');
    });

    it('streaming: bounces misrouted call and emits tool call delta', async () => {
      const res = await postChat(nativeTs, {
        model: 'lumo',
        messages: userMessage('Hello'),
        stream: true,
        tools: dummyTools,
      });

      expect(res.status).toBe(200);
      const text = await res.text();
      const events = parseSSEEvents(text);
      const jsonEvents = events.filter(e => typeof e.data === 'object');

      // Should have a tool_calls delta chunk (from bounce response text detection)
      const toolCallChunk = jsonEvents.find(e => {
        const delta = (e.data as any)?.choices?.[0]?.delta;
        return delta?.tool_calls?.length > 0;
      });
      expect(toolCallChunk).toBeDefined();
      expect((toolCallChunk!.data as any).choices[0].delta.tool_calls[0].function.name).toBe('GetLiveContext');

      // Final chunk should have finish_reason: 'tool_calls'
      const lastJsonEvent = jsonEvents[jsonEvents.length - 1];
      expect((lastJsonEvent.data as any).choices[0].finish_reason).toBe('tool_calls');

      // Text content delta events should not contain the fallback text
      const contentDeltas = jsonEvents
        .filter(e => (e.data as any)?.choices?.[0]?.delta?.content)
        .map(e => (e.data as any).choices[0].delta.content);
      const fullContent = contentDeltas.join('');
      expect(fullContent).not.toContain("don't have access");
    });
  });

  describe('reserved tool name validation', () => {
    beforeAll(() => {
      (getCustomToolsConfig() as any).enabled = true;
    });
    afterAll(() => {
      (getCustomToolsConfig() as any).enabled = false;
      (getCustomToolsConfig() as any).prefix = 'user:';
    });

    it('rejects a nested-shape tool named after a reserved native tool (no prefix)', async () => {
      (getCustomToolsConfig() as any).prefix = '';
      const res = await postChat(ts, {
        model: 'lumo',
        messages: userMessage('Hello'),
        tools: [{ type: 'function', function: { name: 'web_search', parameters: {} } }],
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error.type).toBe('invalid_request_error');
      expect(body.error.param).toBe('tools');
      expect(body.error.code).toBe('reserved_tool_name');
      expect(body.error.message).toContain('Set a non-empty customTools.prefix');
    });

    it('rejects a flat-shape (Home Assistant) tool named after a reserved native tool', async () => {
      (getCustomToolsConfig() as any).prefix = '';
      const res = await postChat(ts, {
        model: 'lumo',
        messages: userMessage('Hello'),
        tools: [{ type: 'function', name: 'proton_info', parameters: {} }],
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error.code).toBe('reserved_tool_name');
    });

    it('allows a raw name matching a reserved tool once a non-empty prefix is configured', async () => {
      (getCustomToolsConfig() as any).prefix = 'user:';
      const res = await postChat(ts, {
        model: 'lumo',
        messages: userMessage('Hello'),
        tools: [{ type: 'function', function: { name: 'web_search', parameters: {} } }],
      });

      expect(res.status).toBe(200);
    });

    it('rejects when prefix concatenation reconstructs a reserved name', async () => {
      (getCustomToolsConfig() as any).prefix = 'web_';
      const res = await postChat(ts, {
        model: 'lumo',
        messages: userMessage('Hello'),
        tools: [{ type: 'function', function: { name: 'search', parameters: {} } }],
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error.code).toBe('reserved_tool_name');
      // A non-empty prefix is already configured here, so the suggestion to set one is pointless.
      expect(body.error.message).not.toContain('Set a non-empty customTools.prefix');
    });

    it('allows a non-colliding custom tool name', async () => {
      (getCustomToolsConfig() as any).prefix = 'user:';
      const res = await postChat(ts, {
        model: 'lumo',
        messages: userMessage('Hello'),
        tools: [{ type: 'function', function: { name: 'get_weather_details', parameters: {} } }],
      });

      expect(res.status).toBe(200);
    });

    it('does not reject reserved names when custom tools are disabled', async () => {
      (getCustomToolsConfig() as any).enabled = false;
      (getCustomToolsConfig() as any).prefix = '';
      try {
        const res = await postChat(ts, {
          model: 'lumo',
          messages: userMessage('Hello'),
          tools: [{ type: 'function', function: { name: 'web_search', parameters: {} } }],
        });

        expect(res.status).toBe(200);
      } finally {
        (getCustomToolsConfig() as any).enabled = true;
      }
    });
  });
});
