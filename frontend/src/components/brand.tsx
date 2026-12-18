import { usePage } from "@inertiajs/react";
import { Activity } from "lucide-react";
import { cn } from "@/lib/utils";
import type { SharedProps } from "@/lib/types";

/** The app's name: PerfWatch, or the agency's when its branding is used for the dashboard. */
export function useBrandName(): string {
  return usePage<SharedProps>().props.appBrand?.name ?? "PerfWatch";
}

/** The mark, the same everywhere: sign-in, the sites list and each site's sidebar. An uploaded square icon replaces it. */
export function BrandMark({ className }: { className?: string }) {
  const icon = usePage<SharedProps>().props.appBrand?.icon;
  if (icon) {
    return (
      <img src={icon} alt="" className={cn("aspect-square size-8 shrink-0 rounded-lg object-contain", className)} />
    );
  }
  return (
    <span
      className={cn(
        "flex aspect-square size-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-brand to-brand/70 text-brand-foreground shadow-sm ring-1 ring-black/5 ring-inset",
        className,
      )}
      aria-hidden
    >
      <Activity className="size-4" strokeWidth={2.25} />
    </span>
  );
}
