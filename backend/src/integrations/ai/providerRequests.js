import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { readSse } from './readSse.js';

export class ProviderError extends Error {
  // Describe a safe failure category without retaining prompt content.
  constructor(kind, message, status = null) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}

// Turn provider HTTP failures into categories used by the fallback service.
function checkResponse(response) {
  if (response.ok) return;
  const temporary = response.status === 429 || response.status >= 500;
  throw new ProviderError(
    temporary ? 'temporary' : 'unavailable',
    `AI provider returned HTTP ${response.status}.`,
    response.status,
  );
}

// Reject unsafe or incomplete model finishes before using their output.
function checkFinish(reason) {
  if (['MAX_TOKENS', 'length'].includes(reason)) {
    throw new ProviderError('truncated', 'AI response reached its output limit.');
  }
  if (['SAFETY', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'content_filter'].includes(reason)) {
    throw new ProviderError('safety', 'AI provider declined this request.');
  }
  if (reason && !['STOP', 'stop', 'tool_calls', 'function_call'].includes(reason)) {
    throw new ProviderError('invalid', 'AI provider returned an incomplete response.');
  }
}

// Validate tool arguments and structured text against their runtime schemas.
function normalizeResult(result, input) {
  const toolCalls = (result.toolCalls ?? []).map((call) => {
    const tool = input.tools?.find((item) => item.name === call.name);
    if (!tool) throw new ProviderError('invalid', 'AI requested an unknown tool.');

    let args;
    try {
      args = typeof call.arguments === 'string'
        ? JSON.parse(call.arguments)
        : call.arguments;
    } catch {
      throw new ProviderError('invalid', 'AI tool arguments were not JSON.');
    }

    const parsed = tool.parameters.safeParse(args);
    if (!parsed.success) {
      throw new ProviderError('invalid', 'AI tool arguments failed validation.');
    }

    return { ...call, arguments: parsed.data };
  });

  let structured = null;
  if (input.schema) {
    try {
      structured = input.schema.parse(JSON.parse(result.text));
    } catch {
      throw new ProviderError('invalid', 'AI structured response failed validation.');
    }
  } else if (!toolCalls.length && !result.text?.trim()) {
    throw new ProviderError('invalid', 'AI provider returned an empty response.');
  }

  return { ...result, toolCalls, structured };
}

// Format tool-call/result turns as plain text context when no tools schema is sent.
function formatToolTurnText(message) {
  if (message.role === 'tool') {
    return `Tool ${message.name} output:\n${message.content}`;
  }
  const summary = (message.toolCalls ?? [])
    .map((call) => `${call.name}(${JSON.stringify(call.arguments)})`)
    .join(', ');
  return [message.content, summary ? `Called tools: ${summary}` : '']
    .filter(Boolean)
    .join('\n');
}

// Convert normalized messages into Gemini content and function responses.
function geminiBody(input) {
  const hasTools = Boolean(input.tools?.length);
  const systemText = input.messages
    .filter((message) => message.role === 'system')
    .map((message) => message.content)
    .join('\n');
  const contents = input.messages
    .filter((message) => message.role !== 'system')
    .map((message) => {
      if (message.role === 'tool') {
        if (!hasTools) {
          return { role: 'user', parts: [{ text: formatToolTurnText(message) }] };
        }
        return {
          role: 'user',
          parts: [{ functionResponse: {
            id: message.toolCallId,
            name: message.name,
            response: { result: message.content },
          } }],
        };
      }

      if (!hasTools && message.toolCalls?.length) {
        return { role: 'model', parts: [{ text: formatToolTurnText(message) }] };
      }

      const parts = [];
      if (message.content) parts.push({ text: message.content });
      for (const call of message.toolCalls ?? []) {
        parts.push(call.providerMetadata?.geminiPart ?? {
          functionCall: { id: call.id, name: call.name, args: call.arguments },
        });
      }
      return { role: message.role === 'assistant' ? 'model' : 'user', parts };
    });

  const body = {
    contents,
    generationConfig: { maxOutputTokens: Math.min(input.maxOutput ?? 1600, 1600) },
  };
  if (systemText) body.systemInstruction = { parts: [{ text: systemText }] };
  if (input.tools?.length) {
    body.tools = [{ functionDeclarations: input.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      parametersJsonSchema: z.toJSONSchema(tool.parameters),
    })) }];
  }
  if (input.schema) {
    body.generationConfig.responseMimeType = 'application/json';
    body.generationConfig.responseJsonSchema = z.toJSONSchema(input.schema);
  }
  return body;
}

// Convert normalized messages into the OpenAI-compatible chat format.
function openAiBody(input, model, streaming) {
  const hasTools = Boolean(input.tools?.length);
  return {
    model,
    messages: input.messages.map((message) => {
      if (message.role === 'tool') {
        if (!hasTools) {
          return { role: 'user', content: formatToolTurnText(message) };
        }
        return { role: 'tool', tool_call_id: message.toolCallId, content: message.content };
      }
      if (message.toolCalls?.length) {
        if (!hasTools) {
          return { role: 'assistant', content: formatToolTurnText(message) };
        }
        return {
          role: 'assistant', content: message.content || null,
          ...message.providerMetadata?.openAiMessage,
          tool_calls: message.toolCalls.map((call) => ({
            ...call.providerMetadata?.providerCall,
            id: call.id,
            type: 'function',
            function: { name: call.name, arguments: JSON.stringify(call.arguments) },
          })),
        };
      }
      return { role: message.role, content: message.content };
    }),
    stream: streaming && !input.schema,
    ...(streaming ? { stream_options: { include_usage: true } } : {}),
    max_tokens: Math.min(input.maxOutput ?? 1600, 1600),
    ...(input.tools?.length ? { tools: input.tools.map((tool) => ({
      type: 'function',
      function: {
        name: tool.name,
        description: tool.description,
        parameters: z.toJSONSchema(tool.parameters),
      },
    })) } : {}),
    ...(input.schema ? { response_format: {
      type: 'json_schema',
      json_schema: { name: 'agentdo_response', schema: z.toJSONSchema(input.schema), strict: true },
    } } : {}),
  };
}

// Send one provider request with cancellation and a private API key header.
async function send(provider, input, signal, streaming) {
  const gemini = provider.name === 'gemini';
  const url = gemini
    ? `https://generativelanguage.googleapis.com/v1beta/models/${provider.model}:` +
      (streaming ? 'streamGenerateContent?alt=sse' : 'generateContent')
    : provider.name === 'groq'
      ? 'https://api.groq.com/openai/v1/chat/completions'
      : 'https://openrouter.ai/api/v1/chat/completions';
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(gemini ? { 'x-goog-api-key': provider.key } : {
        authorization: `Bearer ${provider.key}`,
      }),
    },
    body: JSON.stringify(gemini ? geminiBody(input) : openAiBody(input, provider.model, streaming)),
    signal,
  });
  checkResponse(response);
  return response;
}

// Normalize one complete Gemini or OpenAI-compatible generation.
export async function generateProvider(provider, input, signal) {
  const response = await send(provider, input, signal, false);
  const data = await response.json();

  if (provider.name === 'gemini') {
    const candidate = data.candidates?.[0];
    checkFinish(candidate?.finishReason ?? data.promptFeedback?.blockReason);
    if (!candidate) throw new ProviderError('invalid', 'AI provider returned no candidate.');
    const parts = candidate.content?.parts ?? [];
    return normalizeResult({
      text: parts.filter((part) => typeof part.text === 'string')
        .map((part) => part.text).join(''),
      toolCalls: parts.filter((part) => part.functionCall).map((part) => ({
        id: part.functionCall.id ?? randomUUID(),
        name: part.functionCall.name,
        arguments: part.functionCall.args,
        providerMetadata: { geminiPart: part },
      })),
      usage: {
        inputTokens: data.usageMetadata?.promptTokenCount ?? null,
        outputTokens: data.usageMetadata?.candidatesTokenCount ?? null,
      },
      provider: provider.name,
      model: provider.model,
    }, input);
  }

  const choice = data.choices?.[0];
  checkFinish(choice?.finish_reason);
  if (!choice) throw new ProviderError('invalid', 'AI provider returned no choice.');
  if (choice.message?.refusal) {
    throw new ProviderError('safety', 'AI provider declined this request.');
  }
  return normalizeResult({
    text: choice.message?.content ?? '',
    providerMetadata: choice.message?.reasoning_details
      ? { openAiMessage: { reasoning_details: choice.message.reasoning_details } }
      : undefined,
    toolCalls: (choice.message?.tool_calls ?? []).map((call) => ({
      id: call.id,
      name: call.function?.name,
      arguments: call.function?.arguments,
      providerMetadata: { providerCall: call },
    })),
    usage: {
      inputTokens: data.usage?.prompt_tokens ?? null,
      outputTokens: data.usage?.completion_tokens ?? null,
    },
    provider: provider.name,
    model: data.model ?? provider.model,
  }, input);
}

// Stream text and usage events; tool and schema requests use complete responses.
export async function* streamProvider(provider, input, signal) {
  if (input.schema || input.tools?.length) {
    throw new ProviderError('unsupported', 'Tool or structured requests cannot stream safely.');
  }

  const response = await send(provider, input, signal, true);
  if (!response.body) throw new ProviderError('invalid', 'AI stream has no body.');

  for await (const data of readSse(response.body, signal)) {
    if (data.error) {
      throw new ProviderError('temporary', 'AI provider interrupted the stream.');
    }
    const gemini = provider.name === 'gemini';
    const reason = gemini ? data.candidates?.[0]?.finishReason : data.choices?.[0]?.finish_reason;
    checkFinish(reason);
    const text = gemini
      ? (data.candidates?.[0]?.content?.parts ?? []).map((part) => part.text ?? '').join('')
      : data.choices?.[0]?.delta?.content ?? '';
    if (text) yield { type: 'text', text, provider: provider.name, model: provider.model };

    const usage = gemini ? data.usageMetadata : data.usage;
    if (usage) yield {
      type: 'usage', provider: provider.name, model: provider.model,
      inputTokens: gemini ? usage.promptTokenCount ?? null : usage.prompt_tokens ?? null,
      outputTokens: gemini ? usage.candidatesTokenCount ?? null : usage.completion_tokens ?? null,
    };
  }
}
