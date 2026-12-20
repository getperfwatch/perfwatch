import { router } from "@inertiajs/react";
import { AppLink } from "@/components/app-link";
import { NativeSelect, Section, Tag } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PlainShell } from "@/layouts/PlainShell";

type Row = {
  id: number;
  at: string;
  ago: string;
  user: string;
  action: string;
  subject: string | null;
  site: string | null;
  changes: Record<string, unknown> | null;
  ip: string | null;
  agent: string | null;
};
type Opt = { id: string; name: string };

type Props = {
  rows: Row[];
  page: {
    current: number;
    last: number;
    total: number;
    prev: string | null;
    next: string | null;
  };
  filters: { user: string; site: string; action: string };
  users: Opt[];
  sites: Opt[];
  actions: string[];
  retentionDays: number;
  url: string;
};

const isChange = (v: unknown): v is { from: unknown; to: unknown } =>
  typeof v === "object" && v !== null && !Array.isArray(v) && "from" in v && "to" in v;

function show(v: unknown): string {
  if (v === null || v === undefined || v === "") return "empty";
  if (typeof v === "boolean") return v ? "on" : "off";
  if (Array.isArray(v)) return v.length ? v.map(show).join(", ") : "none";
  if (typeof v === "object") {
    return Object.entries(v as Record<string, unknown>)
      .map(([k, x]) => `${k.replace(/_/g, " ")}: ${show(x)}`)
      .join(", ");
  }
  return String(v);
}

function Changes({ changes }: { changes: Row["changes"] }) {
  if (!changes) return <span className="text-muted-foreground">–</span>;
  return (
    <ul className="space-y-0.5 text-sm">
      {Object.entries(changes).map(([k, v]) => (
        <li key={k}>
          <span className="text-muted-foreground">{k.replace(/_/g, " ")}: </span>
          {isChange(v) ? (
            <>
              <span className="line-through decoration-muted-foreground/60">{show(v.from)}</span>
              {" → "}
              <span className="font-medium">{show(v.to)}</span>
            </>
          ) : (
            <span className={v === "changed" ? "italic" : undefined}>{show(v)}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Readable names for actions that a raw name doesn't say enough about; any other shows as it's recorded. */
const ACTION_LABELS: Record<string, string> = {
  "page_views.clean_up_on": "Turned on the 90-day page view clean-up (page_views.clean_up_on)",
};
const actionLabel = (a: string) => ACTION_LABELS[a] ?? a;

export default function Audit({ rows, page, filters, users, sites, actions, retentionDays, url }: Props) {
  const go = (next: Partial<Props["filters"]>) => {
    const f = { ...filters, ...next };
    const data = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== ""));
    router.get(url, data, { preserveScroll: true, preserveState: true });
  };
  // "site" (the group) and each full action name are both valid filters.
  const groups = Array.from(new Set(actions.map((a) => a.split(".")[0])));
  const filtered = filters.user || filters.site || filters.action;

  return (
    <PlainShell
      section="audit"
      title="Audit log"
      intro={`Who changed what: sites, users, settings, share links, tokens and releases. Passwords, keys and webhook addresses are never stored, only “changed”. Entries are kept for ${retentionDays} days.`}
    >
      <Section>
        <div className="mb-4 flex flex-wrap gap-3">
          <label className="text-sm">
            <span className="mb-1 block text-muted-foreground">Person</span>
            <NativeSelect className="w-44" value={filters.user} onChange={(e) => go({ user: e.target.value })}>
              <option value="">Everyone</option>
              <option value="none">System</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </NativeSelect>
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-muted-foreground">Site</span>
            <NativeSelect className="w-44" value={filters.site} onChange={(e) => go({ site: e.target.value })}>
              <option value="">All sites</option>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </NativeSelect>
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-muted-foreground">Action</span>
            <NativeSelect className="w-56" value={filters.action} onChange={(e) => go({ action: e.target.value })}>
              <option value="">Everything</option>
              {groups.map((g) => (
                <optgroup key={g} label={g}>
                  <option value={g}>All {g} actions</option>
                  {actions
                    .filter((a) => a.startsWith(`${g}.`))
                    .map((a) => (
                      <option key={a} value={a}>
                        {actionLabel(a)}
                      </option>
                    ))}
                </optgroup>
              ))}
            </NativeSelect>
          </label>
          {filtered && (
            <div className="flex items-end">
              <Button variant="ghost" size="sm" onClick={() => router.get(url)}>
                Clear filters
              </Button>
            </div>
          )}
        </div>

        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {filtered ? "Nothing matches these filters." : "Nothing recorded yet."}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Who</TableHead>
                  <TableHead>What</TableHead>
                  <TableHead>Changes</TableHead>
                  <TableHead>From</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id} className="align-top">
                    <TableCell className="whitespace-nowrap" title={r.ago}>
                      {r.at}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{r.user}</TableCell>
                    <TableCell>
                      <Tag>{actionLabel(r.action)}</Tag>
                      <div className="mt-1 text-sm">
                        {r.subject}
                        {r.site && <span className="text-muted-foreground"> · {r.site}</span>}
                      </div>
                    </TableCell>
                    <TableCell className="min-w-64 whitespace-normal">
                      <Changes changes={r.changes} />
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground" title={r.agent ?? undefined}>
                      {r.ip ?? "–"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}

        <div className="mt-4 flex items-center justify-between text-sm text-muted-foreground">
          <span>
            {page.total} {page.total === 1 ? "entry" : "entries"}
            {page.last > 1 && ` · page ${page.current} of ${page.last}`}
          </span>
          <span className="flex gap-2">
            {page.prev && (
              <Button asChild variant="outline" size="sm">
                <AppLink href={page.prev}>Newer</AppLink>
              </Button>
            )}
            {page.next && (
              <Button asChild variant="outline" size="sm">
                <AppLink href={page.next}>Older</AppLink>
              </Button>
            )}
          </span>
        </div>
      </Section>
    </PlainShell>
  );
}
