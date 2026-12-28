/* Express 4 does not notice when the promise of a route fails: whoever asked got no answer, and Node ends the whole program over it
   (28 Dec 2026). From here on such a failure goes to `answerErrors`, like one that is thrown straight away. Imported before any route
   is made (server/index.js). */
import Layer from 'express/lib/router/layer.js';

Layer.prototype.handle_request = function handleRequest(req, res, next) {
  const route = this.handle;
  if (route.length > 3) return next();                                       // for errors only, as Express has it
  try {
    const answer = route(req, res, next);
    if (typeof answer?.catch === 'function') answer.catch((e) => next(e || new Error('the route failed')));
  } catch (e) { next(e); }
  return undefined;
};

/** The last of the routes: one that failed is said in the log, and whoever asked gets a plain answer. */
// eslint-disable-next-line no-unused-vars
export function answerErrors(err, req, res, next) {
  const status = err?.status || err?.statusCode || 500;
  if (status >= 500) console.error(`[server] ${req.method} ${req.path} failed:`, err);
  if (res.headersSent) return res.destroy();                                 // half an answer is out: nothing more can be said
  return res.status(status).json({ error: status === 413 ? 'That is too large.' : status >= 500 ? 'Something went wrong. Please try again.' : err.message });
}
