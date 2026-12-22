import type { ReactNode } from "react";
import { Head, usePage } from "@inertiajs/react";
import { ArrowUpCircle, LayoutDashboard, Plug, Plus, ScrollText, Settings, UserRound, Users } from "lucide-react";
import { AppLink } from "@/components/app-link";
import { Flash, IngestWarning } from "@/components/flash";
import { HealthLink, UpdateLink, VersionNote } from "@/components/health";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
} from "@/components/ui/sidebar";
import { PageBody, TopBar, UserMenu } from "@/layouts/AppShell";
import { BrandMark, useBrandName } from "@/components/brand";
import type { SharedProps } from "@/lib/types";

/** Shell for pages that belong to the whole app rather than one site: sites list, users, account, settings. */
export function PlainShell({
  title,
  intro,
  actions,
  section,
  back,
  children,
}: {
  title: string;
  intro?: ReactNode;
  actions?: ReactNode;
  section: "sites" | "new" | "users" | "account" | "settings" | "status" | "audit" | "api" | "upgrade";
  back?: { href: string; label: string };
  children: ReactNode;
}) {
  const { auth, flash, nav, ingest } = usePage<SharedProps>().props;
  const items = nav
    ? [
        { key: "sites", label: "All sites", href: nav.sites, icon: LayoutDashboard },
        ...(auth?.admin
          ? [
              { key: "new", label: "Add a site", href: nav.newSite, icon: Plus },
              { key: "users", label: "Users", href: nav.users, icon: Users },
              { key: "api", label: "API access", href: nav.apiTokens, icon: Plug },
              { key: "settings", label: "Settings", href: nav.appSettings, icon: Settings },
              { key: "audit", label: "Audit log", href: nav.audit, icon: ScrollText },
              { key: "upgrade", label: "Upgrade", href: nav.upgrade, icon: ArrowUpCircle },
            ]
          : []),
        { key: "account", label: "Your account", href: nav.account, icon: UserRound },
      ]
    : [];
  const brandName = useBrandName();

  return (
    <SidebarProvider>
      <Head title={title} />
      <Sidebar collapsible="icon" variant="inset">
        <SidebarHeader>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton size="lg" asChild>
                <AppLink href={nav?.sites ?? "/"}>
                  <BrandMark />
                  <span className="grid flex-1 text-left text-sm leading-tight">
                    <span className="truncate font-semibold">{brandName}</span>
                    <span className="truncate text-xs text-muted-foreground">All sites</span>
                  </span>
                </AppLink>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarMenu>
              {items.map((item) => (
                <SidebarMenuItem key={item.key}>
                  <SidebarMenuButton asChild isActive={section === item.key} tooltip={item.label}>
                    <AppLink href={item.href}>
                      <item.icon />
                      <span>{item.label}</span>
                    </AppLink>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroup>
        </SidebarContent>
        <SidebarFooter>
          {section !== "upgrade" && <UpdateLink />}
          <HealthLink active={section === "status"} />
          {auth && nav && <UserMenu auth={auth} nav={nav} />}
          <VersionNote />
        </SidebarFooter>
        <SidebarRail />
      </Sidebar>

      <SidebarInset className="min-w-0">
        <TopBar title={title} />
        <PageBody title={title} intro={intro} actions={actions} back={back}>
          <Flash status={flash?.status} />
          <IngestWarning ingest={ingest} />
        </PageBody>
        <div className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-5 px-4 pb-10 md:px-6">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}
