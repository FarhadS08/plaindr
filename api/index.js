// Vercel serverless function entry point. The bundled server
// (dist/index.js, built by `pnpm build`) default-exports the Express
// app and skips listen() when process.env.VERCEL is set.
import app from '../dist/index.js';

export default app;
