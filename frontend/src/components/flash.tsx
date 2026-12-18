import { CircleAlert, CircleCheck, TriangleAlert } from "lucide-react";
import { AppLink } from "@/components/app-link";
import type { Ingest, Silence } from "@/lib/types";
import { cn } from "@/lib/utils";

/** The "saved" message after a form, from the session. */
export function Flash({ status }: { status?: string | null }) {
  if (!status) return null;
  return (
    <div
      role="status"
      className="flex items-start gap-2 rounded-lg border border-primary/30 bg-primary/5 px-4 py-2.5 text-sm"
    >
      <CircleCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
      <span className="min-w-0 break-words">{status}</span>
    </div>
  );
}

/** Validation or action errors that don't belong to one field. */
export function ErrorBox({ errors, className }: { errors: (string | undefined)[]; className?: string }) {
  const list = errors.filter(Boolean);
  if (!list.length) return null;
  return (
    <div
      role="alert"
      className={cn(
        "flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-2.5 text-sm text-destructive",
        className,
      )}
    >
      <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="grid min-w-0 gap-1 break-words">
        {list.map((e, i) => (
          <span key={i}>{e}</span>
        ))}
      </div>
    </div>
  );
}

/** Page views have stopped reaching ClickHouse, so every number on the page is going stale. */
export function IngestWarning({ ingest }: { ingest?: Ingest | null }) {
  if (!ingest || ingest.ok || !ingest.problem) return null;
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-2.5 text-sm text-destructive"
    >
      <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span className="min-w-0 break-words">
        <span className="font-medium">Data has stopped updating.</span> {ingest.problem}
      </span>
    </div>
  );
}

/** This site usually sends page views and has gone quiet: the snippet may be missing or broken. */
export function SilenceWarning({ silence, installUrl }: { silence?: Silence | null; installUrl: string }) {
  if (!silence) return null;
  const hours = silence.hours >= 48 ? `${Math.round(silence.hours / 24)} days` : `${Math.round(silence.hours)} hours`;
  return (
    <div role="status" className="flex items-start gap-2 rounded-lg border border-ni/40 bg-ni/5 px-4 py-2.5 text-sm">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-ni" aria-hidden />
      <span className="min-w-0 break-words">
        <span className="font-medium">No page views for {hours}</span> (last at {silence.lastSeen} UTC). At this site's
        usual rate about {silence.expected.toLocaleString()} would have arrived by now. Check the snippet is still on
        the site:{" "}
        <AppLink href={installUrl} className="underline underline-offset-2">
          install status
        </AppLink>
        .
      </span>
    </div>
  );
}
