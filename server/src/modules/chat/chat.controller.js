const service = require('./chat.service');

/**
 * POST /chat
 * First pass — detect tool call or stream answer directly.
 *
 * SSE events emitted:
 *   { pending: { token, toolName, toolArgs } }  → frontend shows confirm card
 *   { token: "..." }                             → streaming answer token
 *   [DONE]                                       → stream finished
 *   { error: "..." }                             → something went wrong
 */
exports.chat = async (req, res) => {
  const { question } = req.body;

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  try {
    const result = await service.chat(req.userId, question);

    // LLM wants to call a tool — send pending event and stop
    // Frontend will show the confirm card, no DB write yet
    if (result.pending) {
      res.write(`data: ${JSON.stringify({ pending: result.pending })}\n\n`);
      res.write('data: [DONE]\n\n');
      return;
    }

    // LLM answered directly — stream tokens
    for await (const chunk of result.stream) {
      const token = chunk.choices[0]?.delta?.content;
      if (token) res.write(`data: ${JSON.stringify({ token })}\n\n`);
    }

    res.write('data: [DONE]\n\n');
  } catch (err) {
    console.error('[chat] Error:', err.message);
    res.write(`data: ${JSON.stringify({ error: err.message || 'Something went wrong' })}\n\n`);
  } finally {
    res.end();
  }
};

/**
 * POST /chat/confirm
 * Second pass — user confirmed the tool call.
 * Executes addReading, then streams the LLM's natural language response.
 *
 * Body: { token: string, cancelled?: boolean }
 *
 * SSE events emitted:
 *   { tool_call: { name, result } }  → green confirmation bubble
 *   { token: "..." }                 → streaming answer token
 *   [DONE]
 *   { error: "..." }
 */
exports.confirm = async (req, res) => {
  const { token, cancelled } = req.body;

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  try {
    // User cancelled — discard pending entry and tell them
    if (cancelled) {
      service.cancel(token);
      res.write(`data: ${JSON.stringify({ token: 'OK, I won\'t add that reading.' })}\n\n`);
      res.write('data: [DONE]\n\n');
      return;
    }

    const { stream, toolResult } = await service.confirm(token);

    // Notify frontend — triggers green confirmation bubble
    res.write(`data: ${JSON.stringify({ tool_call: { name: 'addReading', result: toolResult } })}\n\n`);

    // Stream the LLM's natural language confirmation
    for await (const chunk of stream) {
      const t = chunk.choices[0]?.delta?.content;
      if (t) res.write(`data: ${JSON.stringify({ token: t })}\n\n`);
    }

    res.write('data: [DONE]\n\n');
  } catch (err) {
    console.error('[chat/confirm] Error:', err.message);
    res.write(`data: ${JSON.stringify({ error: err.message || 'Something went wrong' })}\n\n`);
  } finally {
    res.end();
  }
};
