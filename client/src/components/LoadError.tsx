import { AlertTriangle } from "lucide-react";

/** Shown in place of data that couldn't be loaded. */
export function LoadError({
  title = "Couldn't reach the Plaindr API",
  hint = "The backend may be warming up. Retry in a moment.",
  onRetry,
}: {
  title?: string;
  hint?: string;
  /** Leave it out when trying again can't help. */
  onRetry?: () => void;
}) {
  return (
    <div className="rounded-lg border border-border bg-card p-8 text-center">
      <AlertTriangle className="h-5 w-5 text-amber-500 mx-auto mb-2" />
      <p className="text-sm font-medium mb-1">{title}</p>
      <p className="text-xs text-muted-foreground">{hint}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 text-xs font-medium text-primary hover:underline"
        >
          Retry
        </button>
      )}
    </div>
  );
}
