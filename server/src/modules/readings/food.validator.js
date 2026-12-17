const openai = require('../../lib/openai');
const env = require('../../config/env');

const SYSTEM_PROMPT = `You are a food description validator.
Your only job is to decide if the user's input describes real food, a meal, an ingredient, or a drink.

Reply with ONLY valid JSON — no explanation, no markdown:
{ "isFood": true } or { "isFood": false }

Rules:
- Accept any real food, meal, ingredient, or drink in ANY language (English, Hindi, Kannada, Tamil, etc.)
- Accept vague but real descriptions like "heavy lunch", "some snacks", "tea and biscuits"
- Accept regional Indian foods: idli, dosa, ragi mudde, biryani, poha, upma, etc.
- Reject gibberish, random letters, keyboard mashing (asdfgh, qwerty, bla bla xyz)
- Reject numbers only, single random characters, or meaningless text
- When in doubt, accept it (lean towards true)`;

/**
 * Returns true if the text looks like a real food description, false otherwise.
 * Skips the AI call and returns true if input is empty/blank (food is optional).
 */
async function isFoodDescription(text) {
  if (!text || text.trim() === '') return true;

  try {
    const response = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      temperature: 0,
      max_tokens: 20,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: text.trim() },
      ],
    });

    const raw = response.choices[0].message.content.trim();
    const parsed = JSON.parse(raw);
    return parsed.isFood === true;
  } catch (err) {
    // If the AI call fails for any reason, allow the save to proceed
    console.error('[food-validator] Validation failed, defaulting to accept:', err.message);
    return true;
  }
}

module.exports = { isFoodDescription };
