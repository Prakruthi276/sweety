/**
 * Wraps an async Express route handler so that any rejected promise
 * is forwarded to next(err), which lets errorHandler.js handle it.
 *
 * Without this, Express 4 silently swallows async errors → 500 with no detail.
 */
const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

module.exports = asyncHandler;
