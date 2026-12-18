import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { router } from "@inertiajs/react";
import { Check, Copy, Info } from "lucide-react";
import { Popover } from "radix-ui";
import { cn } from "@/lib/utils";
import { useScrolls } from "@/hooks/use-scrolls";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

/** A titled card: the building block of every page. */
export function Section({
  title,
  description,
  action,
  children,
  className,
  id,
}: {
  title?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <Card id={id} className={cn("gap-4 min-w-0", className)}>
      {(title || description || action) && (
        <CardHeader
          className={
            action
              ? "has-data-[slot=card-action]:grid-cols-1 sm:has-data-[slot=card-action]:grid-cols-[1fr_auto]"
              : undefined
          }
        >
          {title && <CardTitle>{title}</CardTitle>}
          {description && <CardDescription className="max-w-3xl leading-relaxed">{description}</CardDescription>}
          {action && (
            <div
              data-slot="card-action"
              className="sm:col-start-2 sm:row-span-2 sm:row-start-1 sm:self-start sm:justify-self-end"
            >
              {action}
            </div>
          )}
        </CardHeader>
      )}
      {children !== undefined && <CardContent className="min-w-0">{children}</CardContent>}
    </Card>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-balance text-muted-foreground">
      {children}
    </p>
  );
}

export function Hint({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn("text-xs leading-relaxed text-muted-foreground", className)}>{children}</p>;
}

/** Label, control, hint and the field's error. */
export function Field({
  label,
  htmlFor,
  hint,
  error,
  children,
  className,
}: {
  label: ReactNode;
  htmlFor?: string;
  hint?: ReactNode;
  error?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("grid min-w-0 content-start gap-1.5", className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : (
        hint && <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>
      )}
    </div>
  );
}

/** Native select styled like the shadcn input, for plain forms. */
export function NativeSelect({ className, ...props }: React.ComponentProps<"select">) {
  return (
    <select
      className={cn(
        "h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/10 [&>option]:bg-popover",
        className,
      )}
      {...props}
    />
  );
}

export function Code({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <code className={cn("rounded bg-muted px-1.5 py-0.5 font-mono text-[0.8em] break-all", className)}>{children}</code>
  );
}

export function Tag({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2 py-0.5 text-[0.7rem] font-medium whitespace-nowrap text-muted-foreground",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** A <pre> that keyboard users can tab to and scroll, but only while its content overflows. */
export function ScrollPre({ className, children, ...props }: ComponentProps<"pre">) {
  const [ref, scrolls] = useScrolls<HTMLPreElement>(children);
  return (
    <pre
      ref={ref}
      tabIndex={scrolls ? 0 : undefined}
      className={cn("focus-visible:outline-2 focus-visible:outline-ring", className)}
      {...props}
    >
      {children}
    </pre>
  );
}

/** A snippet with a copy button. With `masked`, a secret shows as dots (Show reveals it) but copies in full. */
export function CopyBlock({
  text,
  className,
  masked,
}: {
  text: string;
  className?: string;
  masked?: { secret: string };
}) {
  const [state, setState] = useState<"idle" | "done" | "manual">("idle");
  const [revealed, setRevealed] = useState(false);
  const hide = masked && !revealed && state !== "manual";
  const shown = hide ? text.replace(masked.secret, "•".repeat(12)) : text;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState("done");
    } catch {
      setState("manual");
    }
    setTimeout(() => setState("idle"), 2000);
  };
  return (
    <div className={cn("flex min-w-0 items-start gap-2 rounded-lg border bg-muted/50 p-2 pl-3", className)}>
      <ScrollPre className="min-w-0 flex-1 overflow-x-auto py-1 font-mono text-xs leading-relaxed whitespace-pre select-all">
        {shown}
      </ScrollPre>
      {masked && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 shrink-0 text-xs"
          onClick={() => setRevealed((r) => !r)}
        >
          {revealed ? "Hide" : "Show"}
        </Button>
      )}
      <Button type="button" variant="outline" size="sm" className="h-7 shrink-0 bg-background text-xs" onClick={copy}>
        {state === "done" ? <Check /> : <Copy />}
        {state === "done" ? "Copied" : state === "manual" ? "Select & copy" : "Copy"}
      </Button>
    </div>
  );
}

/** A destructive action behind a confirm dialog; sends the request with Inertia. */
export function ConfirmAction({
  url,
  method = "delete",
  title,
  description,
  confirm = "Remove",
  children,
  size = "sm",
  data,
}: {
  url: string;
  method?: "delete" | "post" | "put";
  title: string;
  description?: ReactNode;
  confirm?: string;
  children: ReactNode;
  size?: "sm" | "default" | "xs";
  data?: Record<string, string | number | boolean>;
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size={size}
          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
        >
          {children}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {description && <AlertDialogDescription>{description}</AlertDialogDescription>}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={() => router.visit(url, { method, data, preserveScroll: true })}>
            {confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** A one-click action (run tests, pull now) posted with Inertia. */
export function PostButton({
  url,
  data,
  children,
  variant = "outline",
  size = "sm",
  disabled,
}: {
  url: string;
  data?: Record<string, string | number>;
  children: ReactNode;
  variant?: "default" | "outline" | "ghost" | "secondary";
  size?: "sm" | "default";
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      disabled={disabled || busy}
      onClick={() =>
        router.post(url, data ?? {}, {
          preserveScroll: true,
          onStart: () => setBusy(true),
          onFinish: () => setBusy(false),
        })
      }
    >
      {children}
    </Button>
  );
}

/** Big number with a label, for stat rows. */
export function Stat({ label, children, className }: { label: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn("grid gap-1", className)}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-3xl font-semibold tracking-tight tabular-nums">{children}</div>
    </div>
  );
}

/** A checkbox with its label on the right and an optional hint below. */
export function CheckField({
  id,
  checked,
  onChange,
  children,
  hint,
  disabled,
}: {
  id: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  children: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <div className="grid gap-1">
      <div className="flex items-start gap-2">
        <Checkbox
          id={id}
          checked={checked}
          disabled={disabled}
          onCheckedChange={(v) => onChange(v === true)}
          className="mt-0.5"
        />
        <Label htmlFor={id} className="leading-snug font-normal">
          {children}
        </Label>
      </div>
      {hint && <p className="pl-6 text-xs leading-relaxed text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** "On this page" links for long pages: sticks under the top bar and marks the section in view. */
export function JumpNav({ items }: { items: { id: string; label: string }[] }) {
  const [current, setCurrent] = useState(items[0]?.id);
  const ids = items.map((i) => i.id).join(",");
  useEffect(() => {
    const els = ids
      .split(",")
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => !!el);
    if (!els.length || typeof IntersectionObserver === "undefined") return;
    const visible = new Map<string, boolean>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) visible.set(e.target.id, e.isIntersecting);
        const first = els.find((el) => visible.get(el.id));
        if (first) setCurrent(first.id);
      },
      { rootMargin: "-72px 0px -55% 0px" },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [ids]);

  return (
    <nav
      aria-label="On this page"
      className="sticky top-14 z-[5] -mx-4 border-b bg-background/85 px-4 py-2 backdrop-blur supports-[backdrop-filter]:bg-background/70 md:-mx-6 md:px-6"
    >
      <ul className="flex gap-1 overflow-x-auto [scrollbar-width:none]">
        {items.map((i) => (
          <li key={i.id} className="shrink-0">
            <a
              href={`#${i.id}`}
              onClick={() => setCurrent(i.id)}
              aria-current={current === i.id ? "location" : undefined}
              className={cn(
                "block rounded-full px-3 py-1 text-xs font-medium whitespace-nowrap text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
                current === i.id && "bg-secondary text-foreground",
              )}
            >
              {i.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** An ⓘ that opens a short explanation on click or tap, so the page itself stays uncluttered. */
export function InfoTip({
  children,
  label = "What this shows",
  className,
}: {
  children: ReactNode;
  label?: string;
  className?: string;
}) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={label}
          className={cn(
            "inline-flex size-5 shrink-0 items-center justify-center rounded-full align-middle text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none data-[state=open]:bg-muted data-[state=open]:text-foreground",
            className,
          )}
        >
          <Info className="size-3.5" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className="z-50 max-w-80 rounded-lg border bg-popover px-3.5 py-3 text-sm leading-relaxed font-normal text-popover-foreground shadow-lg data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"
        >
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
