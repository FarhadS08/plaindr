import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AnswerCard } from "./AnswerCard";

function tooltipFor(company_name: string) {
  const html = renderToStaticMarkup(
    <AnswerCard
      text="They keep your files for 30 days [Source 1]."
      sources={[
        {
          text: "",
          source_url: "https://example.com/rules",
          section_heading: null,
          policy_summary: null,
          relevance_score: 1,
          company_name,
        },
      ]}
    />
  );
  return html.match(/title="([^"]*)"/)?.[1];
}

describe("the label of a citation", () => {
  it("names the company and the website", () => {
    expect(tooltipFor("Hugging Face")).toBe("Hugging Face — example.com");
  });

  it("is only the website for a document without a company", () => {
    expect(tooltipFor("")).toBe("example.com");
  });
});
