import { usePage } from "@inertiajs/react";
import { ArrowUpCircle, HeartPulse } from "lucide-react";
import { AppLink } from "@/components/app-link";
import { SHAPE, TEXT } from "@/components/rating";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import type { HealthLevel, Rating, SharedProps } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Status levels borrow the rating shapes and colours, so they never rest on colour alone. */
export const LEVEL_RATING: Record<HealthLevel, Rating> = { ok: "good", warn: "ni", down: "poor", off: "none" };
export const LEVEL_WORD: Record<HealthLevel, string> = {
  ok: "Working",
  warn: "Needs a look",
  down: "Down",
  off: "Not set up",
};

export function LevelMark({ level, className }: { level: HealthLevel; className?: string }) {
  const r = LEVEL_RATING[level];
  return (
    <span className={cn("inline-block w-3 text-center leading-none", TEXT[r], className)} aria-hidden>
      {SHAPE[r]}
    </span>
  );
}

/** "System status" in the sidebar for admins, marked amber or red when something needs a look. */
export function HealthLink({ active }: { active?: boolean }) {
  const { health } = usePage<SharedProps>().props;
  if (!health) return null;
  const label = `System status: ${LEVEL_WORD[health.level].toLowerCase()}`;
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton asChild isActive={active} tooltip={label}>
          <AppLink href={health.url} aria-label={label}>
            <HeartPulse />
            <span>System status</span>
            {health.level !== "ok" && health.level !== "off" && <LevelMark level={health.level} className="ml-auto" />}
          </AppLink>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

/**
 * "PerfWatch 1.4.4" in small print at the foot of the sidebar, for every signed-in user, so anyone reporting a
 * problem can say which version they're on. Admins can follow it to the Upgrade page. Hidden when the sidebar is
 * collapsed to icons.
 */
export function VersionNote() {
  // `update` is only sent to admins, who are the only ones allowed on the Upgrade page.
  const { appVersion, update } = usePage<SharedProps>().props;
  if (!appVersion) return null;
  const text = appVersion === "dev" ? "PerfWatch (development build)" : `PerfWatch ${appVersion}`;
  const cls = "px-2 text-[11px] text-muted-foreground tabular-nums group-data-[collapsible=icon]:hidden";
  return update ? (
    <AppLink href={update.url} className={cn(cls, "underline-offset-2 hover:text-foreground hover:underline")}>
      {text}
    </AppLink>
  ) : (
    <p className={cls}>{text}</p>
  );
}

/** "Update available" in the sidebar for admins, shown only when a newer release is out. */
export function UpdateLink({ active }: { active?: boolean }) {
  const { update } = usePage<SharedProps>().props;
  if (!update?.available) return null;
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton asChild isActive={active} tooltip="Update available">
          <AppLink href={update.url}>
            <ArrowUpCircle className="text-primary" />
            <span>Update available</span>
          </AppLink>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
