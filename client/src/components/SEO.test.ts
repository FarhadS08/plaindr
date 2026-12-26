import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const client = path.resolve(import.meta.dirname, "../..");

it("the picture for shared links has a full address and exists", () => {
  // Apps that show a preview don't run the website, so this is what they read.
  const html = fs.readFileSync(path.join(client, "index.html"), "utf8");
  for (const tag of ['property="og:image"', 'name="twitter:image"']) {
    const address = html.match(new RegExp(`${tag} content="([^"]+)"`))?.[1];
    const { origin, pathname } = new URL(address!);
    expect(origin).toBe("https://plaindr.com");
    expect(fs.existsSync(path.join(client, "public", pathname))).toBe(true);
  }
});
