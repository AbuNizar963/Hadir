import { RefreshCw } from "lucide-react";

type LoadFailureNoticeProps = {
  title?: string;
  description: string;
  onRetry: () => void;
  retrying?: boolean;
  className?: string;
};

export default function LoadFailureNotice({
  title = "تعذر تحميل البيانات",
  description,
  onRetry,
  retrying = false,
  className = "",
}: LoadFailureNoticeProps) {
  return (
    <div
      role="alert"
      aria-live="polite"
      aria-busy={retrying}
      className={`rounded-xl border border-destructive/30 bg-destructive/5 p-4 ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="font-bold text-destructive">{title}</div>
          <p className="mt-1 text-sm text-muted-foreground">{description}</p>
        </div>
        <button
          type="button"
          onClick={onRetry}
          disabled={retrying}
          className="btn-secondary inline-flex shrink-0 items-center gap-2 text-xs disabled:opacity-60"
        >
          <RefreshCw
            className={`h-4 w-4 ${retrying ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          {retrying ? "جارٍ إعادة المحاولة…" : "إعادة المحاولة"}
        </button>
      </div>
    </div>
  );
}
