const crypto = require('crypto');
const openai = require('../../lib/openai');
const prisma = require('../../lib/prisma');
const env = require('../../config/env');
const readingsService = require('../readings/readings.service');
const { todayString } = require('../../lib/dates');
const pendingStore = require('./pendingStore');

const RETRIEVE_LIMIT = 10;

const SYSTEM_PROMPT = `You are a helpful health assistant for a blood glucose tracking app called Sweety.
Your role is to help users understand their blood glucose readings, trends, and how their food choices affect their glucose levels.

RULES:
- Answer ONLY based on the readings context provided below.
- Do not invent or assume any data not present in the context.
- If the context has no relevant readings, say so clearly.
- Keep answers concise, friendly, and medically responsible.
- Never diagnose or prescribe — always suggest consulting a doctor for medical decisions.
- Refer to blood glucose values in mg/dL.
- Detect the language of the user's question and always respond in that same language.
- If the question is in Kannada (ಕನ್ನಡ), respond entirely in Kannada.
- If the question is in Hindi (हिंदी), respond entirely in Hindi.
- If the question is in English, respond in English.
- If the user wants to add a reading, extract the date (default today: ${todayString()}), slot, and value and call the addReading tool.
- Valid slots are: MORNING_FASTING, AFTER_BREAKFAST, AFTER_LUNCH, AFTER_DINNER.

FOOD AND GLUCOSE ANALYSIS:
- Each reading in the context may include a "Food eaten:" note describing what the user ate before that reading.
- When the user asks food-related questions (e.g. "which food spikes my glucose?", "what should I eat?", "which foods are safe for me?"):
  1. Look through ALL readings in the context that have a "Food eaten:" note.
  2. Group readings by similar food types (e.g. rice-based meals, wheat/chapati meals, light snacks).
  3. Compare the glucose values for each food group.
  4. Identify which foods consistently appear alongside HIGH readings vs. NORMAL readings.
  5. Give a clear, specific answer naming the actual foods from their history.
  6. Suggest they eat more of the foods that correlated with lower readings.
  7. Suggest they reduce or modify the foods that correlated with high readings.
  8. Always end with: "These are patterns from your own data. Please consult your doctor before making major dietary changes."
- If fewer than 7 days of readings with food notes exist, say so and ask them to log food notes for a week before you can give reliable recommendations.
- Glucose danger reference (for context when explaining readings):
  Fasting: Normal < 100, Pre-diabetic 100–125, Diabetic ≥ 126
  Post-meal: Normal < 140, Pre-diabetic 140–199, Diabetic ≥ 200
  Critical low: ≤ 54 (emergency), Low: < 70 (fasting)
  Critical high: ≥ 300 (emergency)`;

const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'addReading',
      description: 'Add a blood glucose reading for the user. Call this when the user says they want to log, add, or record a reading.',
      parameters: {
        type: 'object',
        properties: {
          date: {
            type: 'string',
            description: 'Date of the reading in YYYY-MM-DD format. Use today if not specified.',
          },
          slot: {
            type: 'string',
            enum: ['MORNING_FASTING', 'AFTER_BREAKFAST', 'AFTER_LUNCH', 'AFTER_DINNER'],
            description: 'Time slot of the reading.',
          },
          value: {
            type: 'integer',
            description: 'Blood glucose value in mg/dL. Must be between 40 and 600.',
          },
        },
        required: ['date', 'slot', 'value'],
      },
    },
  },
];

async function retrieveContext(userId, question) {
  const embeddingResponse = await openai.embeddings.create({
    model: env.OPENAI_EMBEDDING_MODEL,
    input: question,
  });
  const questionVector = `[${embeddingResponse.data[0].embedding.join(',')}]`;

  const rows = await prisma.$queryRawUnsafe(
    `SELECT content
     FROM "ReadingEmbedding"
     WHERE "userId" = $1
     ORDER BY embedding <=> $2::vector
     LIMIT $3`,
    userId,
    questionVector,
    RETRIEVE_LIMIT
  );

  return rows.map((r) => r.content);
}

function buildMessages(question, contextChunks) {
  const contextText =
    contextChunks.length > 0
      ? contextChunks.map((c, i) => `${i + 1}. ${c}`).join('\n')
      : 'No readings data available yet.';

  return [
    { role: 'system', content: SYSTEM_PROMPT },
    {
      role: 'user',
      content: `Here are the most relevant readings from my history:\n\n${contextText}\n\nMy question: ${question}`,
    },
  ];
}

/**
 * First pass — detect whether the LLM wants to call a tool.
 *
 * If tool_call detected:
 *   - saves args + messages in pendingStore under a random token
 *   - returns { pending: { token, toolName, toolArgs } }
 *
 * If LLM answers directly:
 *   - returns { stream } for immediate streaming
 */
async function chat(userId, question) {
  const contextChunks = await retrieveContext(userId, question);
  const messages = buildMessages(question, contextChunks);

  const firstResponse = await openai.chat.completions.create({
    model: env.OPENAI_CHAT_MODEL,
    temperature: 0.2,
    stream: false,
    tools: TOOLS,
    tool_choice: 'auto',
    messages,
  });

  const firstChoice = firstResponse.choices[0];

  if (firstChoice.finish_reason === 'tool_calls') {
    const toolCall = firstChoice.message.tool_calls[0];
    const toolArgs = JSON.parse(toolCall.function.arguments);
    const toolName = toolCall.function.name;

    // Generate a short random token to identify this pending confirmation
    const token = crypto.randomBytes(16).toString('hex');

    // Store everything needed to resume after user confirms
    pendingStore.save(token, {
      userId,
      toolName,
      toolArgs,
      toolCallId: toolCall.id,
      assistantMessage: firstChoice.message,
      messages,
    });

    return { pending: { token, toolName, toolArgs } };
  }

  // No tool call — stream the answer directly
  const stream = await openai.chat.completions.create({
    model: env.OPENAI_CHAT_MODEL,
    temperature: 0.2,
    stream: true,
    messages,
  });

  return { stream, pending: null };
}

/**
 * Second pass — called after the user confirms.
 * Executes the tool, feeds result back to LLM, streams final answer.
 */
async function confirm(token) {
  const entry = pendingStore.get(token);
  if (!entry) throw new Error('Confirmation expired or not found. Please try again.');

  pendingStore.remove(token);

  const { userId, toolName, toolArgs, toolCallId, assistantMessage, messages } = entry;

  // Execute the tool
  let toolResult;
  if (toolName === 'addReading') {
    const { reading } = await readingsService.create(userId, toolArgs);
    toolResult = reading;
  } else {
    throw new Error(`Unknown tool: ${toolName}`);
  }

  // Feed tool result back and stream final LLM response
  const messagesWithResult = [
    ...messages,
    assistantMessage,
    {
      role: 'tool',
      tool_call_id: toolCallId,
      content: JSON.stringify(toolResult),
    },
  ];

  const stream = await openai.chat.completions.create({
    model: env.OPENAI_CHAT_MODEL,
    temperature: 0.2,
    stream: true,
    messages: messagesWithResult,
  });

  return { stream, toolResult };
}

/**
 * Called when user cancels — just cleans up the pending store.
 */
function cancel(token) {
  pendingStore.remove(token);
}

module.exports = { chat, confirm, cancel };
