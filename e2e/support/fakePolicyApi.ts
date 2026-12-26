import { answer, type Library } from "./library";
import { json, type Reply, type Responder } from "./reply";

/** Stands in for the Python service: the policies and the answers. */
export function policyApi(library: Library): Responder {
  return request => {
    const url = new URL(request.url());
    const path = decodeURIComponent(url.pathname);
    if (request.method() === "POST") {
      return path === "/api/query/stream" ? streamAnswer() : null;
    }

    if (path === "/api/companies") return json(library.companies);
    if (path === "/api/policies") {
      return json(library.policies.map(({ content: _, ...rest }) => rest));
    }
    if (path === "/api/diffs/recent") {
      const limit = Number(url.searchParams.get("limit"));
      return json(library.diffs.slice(0, limit));
    }

    const [, collection, key] =
      path.match(/^\/api\/(companies|policies|diffs\/by-url|diffs)\/(.+)$/) ??
      [];
    switch (collection) {
      case "companies":
        return one(library.companies.find(({ id }) => id === key));
      case "policies":
        return one(library.policies.find(p => p.source_url === key));
      case "diffs/by-url":
        return json(library.diffs.filter(diff => diff.source_url === key));
      case "diffs":
        return one(library.diffs.find(({ id }) => id === key));
      default:
        return null;
    }
  };
}

function one(item: unknown): Reply {
  return item ? json(item) : json({ detail: "Not found" }, 404);
}

function streamAnswer(): Reply {
  const middle = Math.floor(answer.text.length / 2);
  const events = [
    { type: "sources", sources: answer.sources },
    { type: "token", text: answer.text.slice(0, middle) },
    { type: "token", text: answer.text.slice(middle) },
    { type: "done" },
  ];
  return {
    contentType: "text/event-stream",
    body: events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(""),
  };
}
