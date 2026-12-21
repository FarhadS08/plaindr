import "dotenv/config";
import { createServer } from "http";
import net from "net";
import { createApp } from "./app";
import { missingSettings } from "./env";
import { serveStatic } from "./static";

// The Express app is the default export so the Vercel function
// (api/index.js) can use it directly as its request handler.
const app = createApp();
export default app;

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}

async function findAvailablePort(startPort: number = 3000): Promise<number> {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) {
      return port;
    }
  }
  throw new Error(`No available port found starting from ${startPort}`);
}

async function startServer() {
  const missing = missingSettings();
  if (missing.length > 0) {
    console.error(
      `Missing settings: ${missing.join(", ")}. Parts of the website won't work.`,
    );
  }

  const server = createServer(app);

  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    // Non-literal specifier so esbuild doesn't bundle ./vite (and with
    // it `vite` + vite.config's plugins) into the production build.
    const viteModulePath = "./vite";
    const { setupVite } = (await import(
      viteModulePath
    )) as typeof import("./vite");
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const preferredPort = parseInt(process.env.PORT || "3000");
  const port = await findAvailablePort(preferredPort);

  if (port !== preferredPort) {
    console.log(`Port ${preferredPort} is busy, using port ${port} instead`);
  }

  server.listen(port, () => {
    console.log(`Server running on http://localhost:${port}/`);
  });
}

// On Vercel the platform owns the HTTP server; only listen locally.
if (!process.env.VERCEL) {
  startServer().catch(console.error);
}
