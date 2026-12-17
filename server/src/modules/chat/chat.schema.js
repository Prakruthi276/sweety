const { z } = require('zod');

const chatSchema = z.object({
  question: z
    .string({ required_error: 'Question is required' })
    .trim()
    .min(1, 'Question cannot be empty')
    .max(500, 'Question cannot exceed 500 characters'),
});

const confirmSchema = z.object({
  token: z
    .string({ required_error: 'Token is required' })
    .min(1, 'Token cannot be empty'),
  cancelled: z.boolean().optional(),
});

module.exports = { chatSchema, confirmSchema };
