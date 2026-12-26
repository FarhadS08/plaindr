import { useEffect } from "react";
import { useSearch } from "wouter";

/**
 * Take the question that the command palette left in the address (?q=), and
 * remove it there, so that a refresh doesn't bring it back.
 */
export function takeQuestionFromAddress(): string | null {
  const params = new URLSearchParams(window.location.search);
  const question = params.get("q");
  if (!question) return null;
  params.delete("q");
  const rest = params.toString();
  window.history.replaceState(
    {},
    "",
    window.location.pathname + (rest ? `?${rest}` : "")
  );
  return question;
}

/** Calls `onQuestion` for each question handed over in the address. */
export function useHandedOverQuestion(onQuestion: (question: string) => void) {
  // Only tells that the address changed: its value is decoded once too often.
  const search = useSearch();
  useEffect(() => {
    const question = takeQuestionFromAddress();
    if (question) onQuestion(question);
  }, [search, onQuestion]);
}
