import { useMemo } from "react";
import { ExternalLink, Radio } from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import type { QuerySource } from "@/lib/api";
import { cn } from "@/lib/utils";
import { hostFromUrl } from "../diff-helpers";

/** The policies behind the answer on screen. */
export function SourcesRail({
  sources,
  isStreaming,
  hoveredCitation,
  highlightedCitation,
  lastCited,
  registerRef,
  onCompanyClick,
  className,
}: {
  sources: QuerySource[];
  isStreaming: boolean;
  hoveredCitation: number | null;
  highlightedCitation: number | null;
  lastCited: number | null;
  registerRef: (idx: number, el: HTMLElement | null) => void;
  onCompanyClick: (company: string) => void;
  className?: string;
}) {
  const companies = useMemo(() => {
    const seen = new Map<string, number>();
    sources.forEach(s => {
      const name = s.company_name || hostFromUrl(s.source_url);
      if (!name) return;
      seen.set(name, (seen.get(name) ?? 0) + 1);
    });
    return Array.from(seen.entries()).map(([name, count]) => ({ name, count }));
  }, [sources]);

  return (
    <aside
      className={cn(
        "flex flex-col min-h-0 bg-muted/10",
        className
      )}
    >
      {/* header */}
      <div className="h-11 px-3 flex items-center justify-between border-b border-border">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[10px] font-mono uppercase tracking-[0.14em] text-muted-foreground">
            Cockpit
          </span>
          {isStreaming ? (
            <span className="inline-flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-[0.08em] text-primary">
              <Radio className="h-3 w-3 animate-pulse" />
              <span>reading</span>
              <StreamDots />
            </span>
          ) : (
            <span className="text-[10px] font-mono text-muted-foreground/70">
              {sources.length} source{sources.length === 1 ? "" : "s"}
            </span>
          )}
        </div>
      </div>

      <ScrollArea className="flex-1 min-h-0">
        <div className="p-3 space-y-4">
          {/* scope */}
          <div>
            <div className="flex items-baseline justify-between mb-2">
              <span className="text-[9.5px] font-mono uppercase tracking-[0.18em] text-muted-foreground">
                Scope
              </span>
              <span className="text-[9.5px] font-mono text-muted-foreground/60">
                {companies.length} cos
              </span>
            </div>
            {companies.length === 0 ? (
              <div className="text-[11px] text-muted-foreground/70">
                Waiting for the model to select relevant policies.
              </div>
            ) : (
              <div className="flex flex-wrap gap-1">
                {companies.map(c => (
                  <button
                    key={c.name}
                    type="button"
                    onClick={() => onCompanyClick(c.name)}
                    className="inline-flex items-center gap-1 h-6 px-2 rounded border border-border bg-background hover:border-primary/50 hover:bg-primary/5 text-[10.5px] font-medium transition-colors"
                  >
                    <span className="truncate max-w-[120px]">{c.name}</span>
                    {c.count > 1 && (
                      <span className="font-mono text-muted-foreground text-[9.5px]">
                        {c.count}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="h-px bg-border/60" />

          {/* sources */}
          <div>
            <div className="flex items-baseline justify-between mb-2">
              <span className="text-[9.5px] font-mono uppercase tracking-[0.18em] text-muted-foreground">
                Cited sources
              </span>
              <span className="text-[9.5px] font-mono text-muted-foreground/60">
                ({sources.length})
              </span>
            </div>
            {sources.length === 0 ? (
              <SourcesSkeleton isStreaming={isStreaming} />
            ) : (
              <div className="space-y-2">
                {sources.map((s, i) => {
                  const idx = i + 1;
                  return (
                    <SourceTile
                      key={`${s.source_url}-${idx}`}
                      index={idx}
                      source={s}
                      hovered={hoveredCitation === idx}
                      highlighted={highlightedCitation === idx}
                      lastCited={lastCited === idx}
                      registerRef={el => registerRef(idx, el)}
                    />
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </ScrollArea>
    </aside>
  );
}

function SourcesSkeleton({ isStreaming }: { isStreaming: boolean }) {
  if (!isStreaming) {
    return (
      <div className="rounded border border-dashed border-border bg-background/40 p-3 text-[11px] text-muted-foreground leading-relaxed">
        Sources will appear here as the answer references policies. Each
        citation <span className="font-mono text-foreground/80">[N]</span> in
        the answer maps to a tile on this rail.
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {[0, 1, 2].map(i => (
        <div
          key={i}
          className="rounded border border-border bg-background/60 p-3 space-y-2"
        >
          <Skeleton className="h-3 w-3/4" />
          <Skeleton className="h-2 w-1/2" />
          <Skeleton className="h-8 w-full" />
        </div>
      ))}
    </div>
  );
}

function SourceTile({
  index,
  source,
  hovered,
  highlighted,
  lastCited,
  registerRef,
}: {
  index: number;
  source: QuerySource;
  hovered: boolean;
  highlighted: boolean;
  lastCited: boolean;
  registerRef: (el: HTMLElement | null) => void;
}) {
  const host = hostFromUrl(source.source_url);
  const company = source.company_name || host;
  const policyType = inferPolicyType(source);
  const excerpt = (source.text ?? "").replace(/\s+/g, " ").trim();

  return (
    <a
      ref={registerRef as (el: HTMLAnchorElement | null) => void}
      href={source.source_url}
      target="_blank"
      rel="noreferrer noopener"
      data-company={company}
      className={cn(
        "group block rounded border bg-background p-3 transition-all outline-none",
        "hover:border-primary/40 hover:bg-accent/30",
        highlighted
          ? "border-primary ring-2 ring-primary/40 bg-primary/5"
          : hovered
            ? "border-primary/60"
            : lastCited
              ? "border-primary/40 ring-1 ring-primary/15"
              : "border-border"
      )}
    >
      <div className="flex items-start gap-2.5">
        <span
          className={cn(
            "flex-shrink-0 h-5 w-5 rounded grid place-items-center text-[10px] font-mono font-semibold transition-colors",
            highlighted || hovered
              ? "bg-primary text-primary-foreground"
              : "bg-muted text-foreground border border-border group-hover:bg-primary/10"
          )}
        >
          {index}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <div
              className={cn(
                "text-[12.5px] font-semibold tracking-tight leading-tight break-words",
                hovered && "underline underline-offset-2"
              )}
            >
              {company}
            </div>
            <ExternalLink className="h-3 w-3 text-muted-foreground/50 flex-shrink-0 group-hover:text-foreground" />
          </div>
          <div className="text-[10.5px] font-mono text-muted-foreground break-all">
            {host}
          </div>
          {source.section_heading && (
            <div className="mt-0.5 text-[11.5px] text-foreground/80 break-words leading-snug">
              {source.section_heading}
            </div>
          )}
        </div>
      </div>

      {excerpt && (
        <>
          <div className="my-2.5 h-px bg-border/60" />
          <p className="text-[11.5px] leading-[1.55] text-muted-foreground break-all">
            <span className="text-foreground/60">“</span>
            {excerpt}
            <span className="text-foreground/60">”</span>
          </p>
        </>
      )}

      <div className="flex items-center gap-1.5 mt-2.5">
        {policyType && (
          <span className="inline-flex items-center h-4 px-1.5 rounded border border-border bg-muted/40 text-[9.5px] font-mono uppercase tracking-wide text-muted-foreground">
            {policyType}
          </span>
        )}
        {typeof source.relevance_score === "number" && (
          <span className="inline-flex items-center h-4 px-1.5 rounded border border-border bg-muted/40 text-[9.5px] font-mono text-muted-foreground">
            r {source.relevance_score.toFixed(2)}
          </span>
        )}
      </div>
    </a>
  );
}

function StreamDots() {
  return (
    <span className="inline-flex items-center gap-0.5 ml-0.5">
      {[0, 1, 2].map(i => (
        <span
          key={i}
          className="h-1 w-1 rounded-full bg-primary"
          style={{
            animation: `plaindrPulse 1.2s ${i * 0.2}s infinite ease-in-out`,
          }}
        />
      ))}
      <style>{`
        @keyframes plaindrPulse {
          0%, 100% { opacity: 0.3; transform: scale(0.8); }
          50% { opacity: 1; transform: scale(1.1); }
        }
      `}</style>
    </span>
  );
}

function inferPolicyType(s: QuerySource): string | null {
  const hay =
    `${s.source_url} ${s.section_heading ?? ""} ${s.policy_summary ?? ""}`.toLowerCase();
  if (hay.includes("privacy")) return "privacy";
  if (hay.includes("terms")) return "tos";
  if (hay.includes("security")) return "security";
  if (hay.includes("cookie")) return "cookies";
  if (hay.includes("acceptable use")) return "aup";
  return null;
}
