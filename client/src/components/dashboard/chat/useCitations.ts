import { useCallback, useMemo, useRef, useState } from "react";

const HIGHLIGHT_MS = 1600;

/** Connects the [N] labels in an answer with the tiles in the sources rail. */
export function useCitations() {
  const [hovered, setHovered] = useState<number | null>(null);
  const [highlighted, setHighlighted] = useState<number | null>(null);
  const tilesRef = useRef(new Map<number, HTMLElement>());

  const registerTile = useCallback((index: number, el: HTMLElement | null) => {
    if (el) tilesRef.current.set(index, el);
    else tilesRef.current.delete(index);
  }, []);

  const handlers = useMemo(
    () => ({
      onCitationHover: setHovered,
      onCitationClick: (index: number) => {
        setHighlighted(index);
        tilesRef.current
          .get(index)
          ?.scrollIntoView({ behavior: "smooth", block: "center" });
        window.setTimeout(
          () => setHighlighted(prev => (prev === index ? null : prev)),
          HIGHLIGHT_MS
        );
      },
    }),
    []
  );

  const clear = useCallback(() => {
    setHovered(null);
    setHighlighted(null);
  }, []);

  return { hovered, highlighted, registerTile, handlers, clear };
}
