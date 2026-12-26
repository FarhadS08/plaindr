import { HEALTHY_STATUS_NAME, REQUEST_TIMEOUT_MS } from "./config.mjs";

const READ_ATTEMPTS = 3;
const RETRY_PAUSE_MS = 5000;

/** The few GitHub calls the live check needs. A dry run only reads. */
export function createGitHub({
  repository,
  token,
  clock,
  log,
  dryRun = false,
  fetch = globalThis.fetch,
}) {
  async function request(method, path, payload) {
    const response = await fetch(
      `https://api.github.com/repos/${repository}${path}`,
      {
        method,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: {
          accept: "application/vnd.github+json",
          ...(token && { authorization: `Bearer ${token}` }),
        },
        body: payload && JSON.stringify(payload),
      }
    );
    if (!response.ok) {
      throw new Error(`GitHub answered ${method} with ${response.status}`);
    }
    return response.json();
  }

  async function read(path) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await request("GET", path);
      } catch (error) {
        if (attempt === READ_ATTEMPTS) throw error;
        await clock.sleep(RETRY_PAUSE_MS);
      }
    }
  }

  // Not tried again: a lost answer would leave the same text there twice.
  async function write(path, payload) {
    if (!dryRun) return request("POST", path, payload);
    const { title, body, description } = payload;
    const text = [title, body, description].filter(Boolean).join("\n");
    log(`Dry run, not sent to GitHub:\n${text}`);
    return { number: 0 };
  }

  const statuses = sha => read(`/commits/${sha}/statuses?per_page=100`);

  return {
    statuses,
    wasHealthy: async sha =>
      (await statuses(sha)).some(
        ({ context, state }) =>
          context === HEALTHY_STATUS_NAME && state === "success"
      ),
    markHealthy: (sha, runUrl) =>
      write(`/statuses/${sha}`, {
        context: HEALTHY_STATUS_NAME,
        state: "success",
        description: "The live site works with this version",
        target_url: runUrl,
      }),
    mainHead: async () => (await read("/git/ref/heads/main")).object.sha,
    openIssue: async (title, body) =>
      (await write("/issues", { title, body })).number,
    comment: (issue, body) => write(`/issues/${issue}/comments`, { body }),
  };
}
