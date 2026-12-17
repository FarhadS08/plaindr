/**
 * The sign-up email is pasted into Supabase by hand, so nothing else checks
 * this file. A broken link in it locks every new user out.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const html = readFileSync(
  path.join(root, "supabase/templates/confirm-signup.html"),
  "utf8",
);

describe("sign-up confirmation email", () => {
  it("links the button and the written-out address to the confirmation", () => {
    const links = [...html.matchAll(/<a href="([^"]*)"/g)].map(m => m[1]);
    expect(links).toEqual(["{{ .ConfirmationURL }}", "{{ .ConfirmationURL }}"]);
  });

  it("uses only the placeholder that Supabase fills in", () => {
    const placeholders = new Set(html.match(/\{\{.*?\}\}/g));
    expect([...placeholders]).toEqual(["{{ .ConfirmationURL }}"]);
  });

  it("shows the white logo when the mail app is in dark mode", () => {
    expect(html).toContain('<meta name="color-scheme" content="light dark">');
    expect(html).toMatch(
      /<source srcset="[^"]*-white\.png" media="\(prefers-color-scheme: dark\)">/,
    );
  });

  it("keeps the name readable in dark mode when images are blocked", () => {
    expect(html).toMatch(/<img [^>]*class="logo"[^>]* alt="Plaindr"/);
    expect(html).toContain(".logo { color: #EDEEF5 !important; }");
  });

  it("loads its images from the website, where they exist", () => {
    const images = [...html.matchAll(/ (?:src|srcset)="([^"]*)"/g)].map(m => m[1]);
    expect(images).toHaveLength(2); // the logo, for light and for dark mode
    for (const src of images) {
      expect(src).toMatch(/^https:\/\/plaindr\.com\//);
      const file = path.join(root, "client/public", new URL(src).pathname);
      expect(existsSync(file), file).toBe(true);
    }
  });
});
