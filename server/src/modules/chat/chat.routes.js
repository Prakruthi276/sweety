const { Router } = require('express');
const authenticate = require('../../middleware/authenticate');
const validate = require('../../middleware/validate');
const { chatSchema, confirmSchema } = require('./chat.schema');
const controller = require('./chat.controller');

const router = Router();

// First pass — detect tool call or stream answer directly
router.post('/', authenticate, validate(chatSchema), controller.chat);

// Second pass — user confirmed or cancelled the pending tool call
router.post('/confirm', authenticate, validate(confirmSchema), controller.confirm);

module.exports = router;
