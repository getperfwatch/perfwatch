import { useEffect, useState, type ReactNode } from "react";
import { Head, router, usePage } from "@inertiajs/react";
import { AppLink } from "@/components/app-link";
import {
  Accessibility,
  BookMarked,
  Check,
  ChevronLeft,
  ChevronRight,
  Bug,
  ChevronsUpDown,
  FlaskConical,
  Gauge,
  Globe,
  HeartPulse,
  LayoutDashboard,
  LogOut,
  Moon,
  MousePointer2,
  MousePointerClick,
  Move,
  Plug,
  Puzzle,
  Server,
  ScrollText,
  Settings,
  Sun,
  Timer,
  Users,
  FileText,
  Eye,
  DatabaseZap,
  ShoppingCart,
  Route,
  TestTubeDiagonal,
  ShieldCheck,
  FileChartColumn,
  CircleHelp,
  Ruler,
  ArrowUpCircle,
} from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { FilterBar } from "@/components/filter-bar";
import { Flash, IngestWarning, SilenceWarning } from "@/components/flash";
import { HealthLink, UpdateLink, VersionNote } from "@/components/health";
import { BrandMark, useBrandName } from "@/components/brand";
import { cn } from "@/lib/utils";
import { metricPath, withFilters } from "@/lib/filters";
import { PLAIN } from "@/lib/fmt";
import type { Nav, SharedProps, ShellProps } from "@/lib/types";

type NavItem = {
  key: string;
  label: string;
  short?: string;
  tooltip?: string;
  href: string;
  icon: typeof Gauge;
  badge?: number;
};
type NavGroup = { id: string; label?: string; items: NavItem[]; collapsed?: boolean };

/** Pages that don't use the dashboard filters. */
const NO_FILTERS = [
  "install",
  "lab",
  "crux",
  "uptime",
  "releases",
  "settings",
  "checks",
  "experiments",
  "flows",
  "accessibility",
  "report",
  "help",
];

export function AppShell({
  shell,
  title,
  intro,
  actions,
  children,
}: {
  shell: ShellProps;
  title: string;
  intro?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const { auth, shareLink, flash, nav, ingest } = usePage<SharedProps>().props;
  const { site, sites, section, routes, filters } = shell;
  const shared = !!shareLink && !auth;
  const keep = (path: string) => withFilters(path, filters);
  const path = typeof window === "undefined" ? routes.overview : window.location.pathname;

  // Four groups, most used first. The last two start folded so the everyday pages stand out;
  // the group holding the current page is always open.
  const groups: NavGroup[] = [
    {
      id: "home",
      items: [
        {
          key: "overview",
          label: "Overview",
          href: keep(routes.overview),
          icon: LayoutDashboard,
          badge: shell.noticeCount,
        },
      ],
    },
    {
      id: "vitals",
      label: "Web Vitals",
      items: [
        {
          key: "lcp",
          label: PLAIN.lcp,
          short: "LCP",
          tooltip: "Largest Contentful Paint",
          href: keep(metricPath(routes, "lcp")),
          icon: Eye,
        },
        {
          key: "inp",
          label: PLAIN.inp,
          short: "INP",
          tooltip: "Interaction to Next Paint",
          href: keep(metricPath(routes, "inp")),
          icon: MousePointerClick,
        },
        {
          key: "cls",
          label: PLAIN.cls,
          short: "CLS",
          tooltip: "Cumulative Layout Shift",
          href: keep(metricPath(routes, "cls")),
          icon: Move,
        },
        {
          key: "fcp",
          label: PLAIN.fcp,
          short: "FCP",
          tooltip: "First Contentful Paint",
          href: keep(metricPath(routes, "fcp")),
          icon: Timer,
        },
        {
          key: "ttfb",
          label: PLAIN.ttfb,
          short: "TTFB",
          tooltip: "Time to First Byte",
          href: keep(metricPath(routes, "ttfb")),
          icon: Server,
        },
      ],
    },
    {
      id: "explore",
      label: "Explore",
      items: [
        { key: "pages", label: "Pages", href: keep(routes.pages), icon: FileText },
        { key: "third", label: "Scripts & third parties", href: keep(routes.third), icon: Puzzle },
        { key: "cache", label: "Cache", href: keep(routes.cache), icon: DatabaseZap },
        { key: "custom", label: "Custom timings", href: keep(routes.custom), icon: Ruler },
        { key: "conversions", label: "Conversions", href: keep(routes.conversions), icon: ShoppingCart },
        ...(routes.clicks
          ? [{ key: "clicks", label: "Clicks & scrolling", href: keep(routes.clicks), icon: MousePointer2 }]
          : []),
        { key: "errors", label: "Errors & console", href: keep(routes.errors), icon: Bug },
        { key: "releases", label: "Releases & review", href: keep(routes.releases), icon: BookMarked },
      ],
    },
    {
      id: "lab",
      label: "Lab & monitoring",
      collapsed: true,
      items: [
        { key: "lab", label: "Lab tests", href: keep(routes.lab), icon: FlaskConical },
        { key: "flows", label: "User flows", href: routes.flows, icon: Route },
        { key: "experiments", label: "Experiments", href: routes.experiments, icon: TestTubeDiagonal },
        { key: "checks", label: "Staging checks", href: routes.checks, icon: ShieldCheck },
        { key: "crux", label: "Google CrUX", href: keep(routes.crux), icon: Globe },
        { key: "uptime", label: "Uptime", href: routes.uptime, icon: HeartPulse },
      ],
    },
  ];
  if (routes.accessibility)
    groups.push({
      id: "a11y",
      label: "Accessibility",
      items: [{ key: "accessibility", label: "Accessibility scan", href: routes.accessibility, icon: Accessibility }],
    });
  const setup: NavItem[] = [];
  if (!shared) setup.push({ key: "report", label: "Client report", href: routes.report, icon: FileChartColumn });
  if (!shared) setup.push({ key: "install", label: "Install & status", href: routes.install, icon: Plug });
  if (!shared && auth?.admin)
    setup.push({ key: "settings", label: "Site settings", href: routes.settings, icon: Settings });
  setup.push({ key: "help", label: "Help & glossary", href: routes.help, icon: CircleHelp });
  groups.push({ id: "setup", label: shared ? "Help" : "Reports & setup", items: setup, collapsed: true });
  // Before the first page view, the real-visitor pages would all be empty: keep the sidebar to what works today.
  const waiting = shell.hasData === false;
  const shown = waiting
    ? groups.filter((g) => g.id !== "vitals" && g.id !== "explore").map((g) => ({ ...g, collapsed: false }))
    : groups;

  return (
    <SidebarProvider>
      <Head title={`${title} · ${site.name}`} />
      <Sidebar collapsible="icon" variant="inset">
        <SidebarHeader>
          <SiteSwitcher site={site} sites={sites} shared={shared} />
        </SidebarHeader>
        <SidebarContent>
          {shown.map((g) => (
            <NavSection key={g.id} group={g} section={section} />
          ))}
          {waiting && (
            <p className="px-4 py-2 text-xs leading-relaxed text-muted-foreground group-data-[collapsible=icon]:hidden">
              Pages, metrics and the rest appear once the first page view arrives.
            </p>
          )}
        </SidebarContent>
        <SidebarFooter>
          <UpdateLink />
          <HealthLink />
          {auth && nav ? (
            <UserMenu auth={auth} nav={nav} />
          ) : (
            shared && (
              <p className="px-2 py-1 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">
                Read-only view shared with you.
              </p>
            )
          )}
          <VersionNote />
        </SidebarFooter>
        <SidebarRail />
      </Sidebar>

      <SidebarInset className="min-w-0">
        <TopBar
          crumb={
            <AppLink
              href={keep(routes.overview)}
              className="hidden max-w-48 truncate text-muted-foreground hover:text-foreground sm:inline"
            >
              {site.name}
            </AppLink>
          }
          title={title}
        >
          {shared && (
            <span
              className="rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground"
              title="Shared with you as a read-only link"
            >
              Read-only
            </span>
          )}
          {section !== "help" && (
            <Button variant="ghost" size="icon" className="size-8 text-muted-foreground" asChild>
              <AppLink href={`${routes.help}#${section}`} title="Help for this page" aria-label="Help for this page">
                <CircleHelp />
              </AppLink>
            </Button>
          )}
        </TopBar>

        <PageBody title={title} intro={intro} actions={actions}>
          <Flash status={flash?.status} />
          <IngestWarning ingest={ingest} />
          {ingest?.ok !== false && <SilenceWarning silence={shell.silence} installUrl={routes.install} />}
        </PageBody>
        <div className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-5 px-4 pb-10 md:px-6">
          {!NO_FILTERS.includes(section) && !waiting && <FilterBar filters={filters} path={path} />}
          {!NO_FILTERS.includes(section) && !waiting && filters.tooFew && (
            <p role="status" className="rounded-lg border bg-muted/40 px-4 py-2.5 text-sm">
              Fewer than {filters.tooFew} page views match, so shared links don’t show them, to protect visitors’
              privacy. Choose a longer date range or remove a filter.
            </p>
          )}
          {children}
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}

const NAV_KEY = "pw.nav.";

/** A sidebar group whose heading folds it away; the choice is remembered per browser. */
export function NavSection({ group, section }: { group: NavGroup; section: string }) {
  const current = group.items.some((i) => i.key === section);
  const [open, setOpen] = useState(() => {
    try {
      const saved = localStorage.getItem(NAV_KEY + group.id);
      if (saved !== null) return saved === "1";
    } catch {
      /* not remembered */
    }
    return !group.collapsed;
  });
  const shown = open || current;
  const toggle = () => {
    const next = !shown;
    setOpen(next);
    try {
      localStorage.setItem(NAV_KEY + group.id, next ? "1" : "0");
    } catch {
      /* not remembered */
    }
  };
  const listId = `nav-${group.id}`;

  return (
    <SidebarGroup className="py-1">
      {group.label && (
        <SidebarGroupLabel asChild>
          <button
            type="button"
            onClick={toggle}
            aria-expanded={shown}
            aria-controls={listId}
            className="group/label w-full cursor-pointer hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
          >
            {group.label}
            <ChevronRight className={cn("ml-auto transition-transform duration-200", shown && "rotate-90")} />
          </button>
        </SidebarGroupLabel>
      )}
      {/* Folded groups still show as icons when the sidebar is collapsed to icons. */}
      <SidebarMenu id={listId} className={cn(!shown && "hidden group-data-[collapsible=icon]:flex")}>
        {group.items.map((item) => (
          <SidebarMenuItem key={item.key}>
            {/* Labels wrap rather than cut off, so none is lost when people widen text spacing (WCAG 1.4.12). */}
            <SidebarMenuButton
              asChild
              isActive={section === item.key}
              // The badge itself ignores the mouse, so the row says what its number means, also when the sidebar is open.
              tooltip={
                item.badge
                  ? { children: `${item.label}: ${needAttention(item.badge)}`, hidden: false }
                  : (item.tooltip ?? item.label)
              }
              title={item.tooltip}
              className="h-auto min-h-8 [&>span:last-child]:whitespace-normal!"
            >
              <AppLink href={item.href}>
                <item.icon />
                {item.short ? (
                  <span className="flex min-w-0 items-baseline gap-1.5">
                    <span className="w-9 shrink-0 font-medium">{item.short}</span>
                    <span className="min-w-0 leading-snug break-words text-muted-foreground">{item.label}</span>
                  </span>
                ) : (
                  <span className="leading-snug break-words">
                    {item.label}
                    {!!item.badge && <span className="sr-only">, {needAttention(item.badge)}</span>}
                  </span>
                )}
              </AppLink>
            </SidebarMenuButton>
            {!!item.badge && (
              <SidebarMenuBadge className="bg-ni/15 text-ni" aria-hidden>
                {item.badge}
              </SidebarMenuBadge>
            )}
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </SidebarGroup>
  );
}

/** What a menu badge counts, in the words of the Overview page's "What needs attention". */
const needAttention = (n: number) => (n === 1 ? "1 notice needs attention" : `${n} notices need attention`);

/** The sticky bar over every page: sidebar toggle, where you are, and page-level buttons. */
export function TopBar({ crumb, title, children }: { crumb?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-2 rounded-t-xl border-b bg-background/80 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/60">
      <SidebarTrigger className="-ml-1" />
      <Separator orientation="vertical" className="mr-1 data-[orientation=vertical]:h-4" />
      <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-sm">
        {crumb}
        {crumb && <ChevronRight className="hidden size-3.5 shrink-0 text-muted-foreground/60 sm:block" aria-hidden />}
        <span className="truncate font-medium" aria-current="page">
          {title}
        </span>
      </nav>
      <div className="ml-auto flex items-center gap-1">
        {children}
        <ThemeToggle />
      </div>
    </header>
  );
}

/** Page title, its one-line intro, page actions, and any banners above the content. */
export function PageBody({
  title,
  intro,
  actions,
  back,
  children,
}: {
  title: string;
  intro?: ReactNode;
  actions?: ReactNode;
  back?: { href: string; label: string };
  children?: ReactNode;
}) {
  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-4 px-4 pt-5 pb-5 md:px-6 md:pt-7">
      {children}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="max-w-3xl min-w-0">
          {back && (
            <AppLink
              href={back.href}
              className="mb-1.5 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
            >
              <ChevronLeft className="size-4" aria-hidden />
              {back.label}
            </AppLink>
          )}
          <h1 className="text-2xl font-semibold tracking-tight text-balance md:text-[1.75rem]">{title}</h1>
          {intro && <p className="mt-1.5 text-sm leading-relaxed text-pretty text-muted-foreground">{intro}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  );
}

function SiteSwitcher({
  site,
  sites,
  shared,
}: {
  site: ShellProps["site"];
  sites: ShellProps["sites"];
  shared: boolean;
}) {
  const logo = <BrandMark />;
  const brandName = useBrandName();
  const text = (
    <span className="grid flex-1 text-left text-sm leading-tight">
      <span className="truncate font-semibold">{site.name}</span>
      <span className="truncate text-xs text-muted-foreground">{brandName}</span>
    </span>
  );

  if (shared || sites.length < 2) {
    return (
      <SidebarMenu>
        <SidebarMenuItem>
          <SidebarMenuButton size="lg" asChild>
            <div>
              {logo}
              {text}
            </div>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    );
  }
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg" className="data-[state=open]:bg-sidebar-accent">
              {logo}
              {text}
              <ChevronsUpDown className="ml-auto" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="min-w-56" align="start">
            <DropdownMenuLabel className="text-xs text-muted-foreground">Switch site</DropdownMenuLabel>
            {sites.map((s) => (
              <DropdownMenuItem key={s.id} onSelect={() => router.visit(s.href)}>
                {s.name}
                {s.id === site.id && <Check className="ml-auto" />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

export function UserMenu({ auth, nav }: { auth: NonNullable<SharedProps["auth"]>; nav: Nav }) {
  const go = (href: string) => () => router.visit(href);
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg" className="data-[state=open]:bg-sidebar-accent">
              <span className="flex size-8 items-center justify-center rounded-lg bg-muted text-sm font-medium">
                {auth.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-medium">{auth.name}</span>
                <span className="truncate text-xs text-muted-foreground">{auth.email}</span>
              </span>
              <ChevronsUpDown className="ml-auto" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="min-w-56" side="top" align="start">
            <DropdownMenuItem onSelect={go(nav.sites)}>
              <LayoutDashboard /> All sites
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={go(nav.account)}>
              <Settings /> Account
            </DropdownMenuItem>
            {auth.admin && (
              <>
                <DropdownMenuItem onSelect={go(nav.users)}>
                  <Users /> Users
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={go(nav.apiTokens)}>
                  <Plug /> API access
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={go(nav.appSettings)}>
                  <Settings /> Settings
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={go(nav.audit)}>
                  <ScrollText /> Audit log
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={go(nav.upgrade)}>
                  <ArrowUpCircle /> Upgrade
                </DropdownMenuItem>
              </>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => router.post(nav.logout)}>
              <LogOut /> Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

export function ThemeToggle() {
  const [dark, setDark] = useState(
    () => typeof document !== "undefined" && document.documentElement.classList.contains("dark"),
  );
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    try {
      localStorage.setItem("perf-theme", dark ? "dark" : "light");
    } catch {
      /* private mode: theme just isn't remembered */
    }
  }, [dark]);
  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-8"
      onClick={() => setDark(!dark)}
      aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
    >
      {dark ? <Sun /> : <Moon />}
    </Button>
  );
}
