import { backendUrl, websiteUrl } from "./config.mjs";

/**
 * @typedef {object} ProbeResult
 * @property {string} name
 * @property {"website" | "backend"} service
 * @property {boolean} ok
 * @property {"app" | "outside"} [cause] Whether our code could be the reason.
 * @property {string} [reason] Plain words. Never holds anything a server sent,
 *   because it ends up in a public issue.
 * @property {number} [count]
 */

const SMALLEST_SHARE_OF_USUAL_COUNT = 0.5;

// Railway answers for a crashed app with an HTTP error. Not reaching Railway at
// all (name lookup, refused connection, certificate) is never down to our code.
const OUTSIDE_ERROR =
  /^(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|UND_ERR_CONNECT_TIMEOUT|CERT_|ERR_TLS|ERR_SSL|DEPTH_ZERO|UNABLE_TO)/;

class ProbeFailure extends Error {
  constructor(reason, cause = "app") {
    super(reason);
    this.cause = cause;
  }
}

function requireAnswer(response) {
  if (response.error) {
    if (OUTSIDE_ERROR.test(response.error)) {
      throw new ProbeFailure(
        "could not be reached over the network",
        "outside"
      );
    }
    throw new ProbeFailure("did not answer in time or broke off");
  }
  if (response.unknownToRailway) {
    throw new ProbeFailure("is not known to Railway", "outside");
  }
  if (response.status !== 200) {
    throw new ProbeFailure(`answered with status ${response.status}`);
  }
  return response;
}

function readJson(response) {
  try {
    return JSON.parse(requireAnswer(response).body);
  } catch (error) {
    if (error instanceof ProbeFailure) throw error;
    throw new ProbeFailure("sent data that can't be read");
  }
}

function assetPaths(html) {
  const tags = html.match(/<(?:script|link)\b[^>]*>/g) ?? [];
  const paths = tags
    .map(tag => /\b(?:src|href)="(\/assets\/[^"]+)"/.exec(tag)?.[1])
    .filter(Boolean);
  return {
    scripts: paths.filter(path => path.endsWith(".js")),
    styles: paths.filter(path => path.endsWith(".css")),
  };
}

async function checkWebsite(get) {
  const { body } = requireAnswer(await get(websiteUrl));
  const { scripts, styles } = assetPaths(body);
  if (!body.includes('id="root"') || !scripts.length || !styles.length) {
    throw new ProbeFailure(
      "sent a page without its content, scripts or styles"
    );
  }
  const checkAsset = async (path, kind, typePattern) => {
    const asset = requireAnswer(await get(new URL(path, websiteUrl).href));
    // The server answers a missing file with the home page and status 200.
    if (!typePattern.test(asset.contentType) || !asset.body) {
      throw new ProbeFailure(`has a ${kind} file that doesn't load`);
    }
  };
  await Promise.all([
    ...scripts.map(path => checkAsset(path, "script", /javascript/)),
    ...styles.map(path => checkAsset(path, "style", /text\/css/)),
  ]);
}

const checkHealth = path => async get => {
  const health = readJson(await get(backendUrl + path));
  if (health?.status !== "ok") throw new ProbeFailure("did not report healthy");
};

const checkList = (path, fields) => async (get, usualCount) => {
  const list = readJson(await get(backendUrl + path));
  if (!Array.isArray(list)) throw new ProbeFailure("did not send a list");
  if (list.length === 0) throw new ProbeFailure("sent an empty list");
  // Most, not all: one odd entry in the data is no reason to undo a change.
  const complete = list.filter(entry => fields.every(f => entry?.[f]));
  if (complete.length <= list.length / 2) {
    throw new ProbeFailure("sent entries with missing details");
  }
  if (list.length < (usualCount ?? 0) * SMALLEST_SHARE_OF_USUAL_COUNT) {
    throw new ProbeFailure(
      `sent ${list.length} entries, ${usualCount} before this change`
    );
  }
  return list.length;
};

const PROBES = [
  { name: "Website", service: "website", check: checkWebsite },
  { name: "Backend health", service: "backend", check: checkHealth("/health") },
  {
    name: "Voice health",
    service: "backend",
    check: checkHealth("/api/voice/health"),
  },
  {
    name: "Company list",
    service: "backend",
    check: checkList("/api/companies", ["id", "name"]),
  },
  {
    name: "Policy list",
    service: "backend",
    check: checkList("/api/policies", ["id", "title"]),
  },
  {
    name: "Recent changes",
    service: "backend",
    check: checkList("/api/diffs/recent", ["id", "source_url"]),
  },
];

/**
 * Check every part of the live site once.
 * @param {(url: string) => Promise<object>} get
 * @param {Record<string, number>} [usualCounts] List sizes before the change.
 * @returns {Promise<ProbeResult[]>}
 */
export function probeAll(get, usualCounts = {}) {
  return Promise.all(
    PROBES.map(async ({ name, service, check }) => {
      try {
        const count = await check(get, usualCounts[name]);
        return { name, service, ok: true, ...(count && { count }) };
      } catch (error) {
        if (!(error instanceof ProbeFailure)) throw error;
        const { message: reason, cause } = error;
        return { name, service, ok: false, cause, reason };
      }
    })
  );
}
