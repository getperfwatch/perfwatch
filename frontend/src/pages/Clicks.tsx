import { AppLink } from "@/components/app-link";
import { Empty, Hint, Section } from "@/components/kit";
import { ElementName, Heatmap, type HeatmapData } from "@/components/heatmap";
import { homeLabel, trimUrl } from "@/components/tables";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AppShell } from "@/layouts/AppShell";
import { withFilters } from "@/lib/filters";
import { int, isLow, share } from "@/lib/fmt";
import type { ShellProps } from "@/lib/types";

type Element = { template: string; selector: string; name: string; clicks: number; clicked: number; views: number };
type Trouble = {
  template: string;
  selector: string;
  name: string;
  clicks: number;
  affected: number;
  page_count: number;
  pages: string[];
};
type Props = ShellProps & {
  enabled: boolean;
  /** Labels of the filters that were on but can't apply here. */
  ignoredFilters: string[];
  /** Share of page views recorded, 0 to 1. */
  sample: number;
  summary: { views: number; clicks: number; clicked: number; rage: number; dead: number } | null;
  elements: Element[];
  rage: Trouble[];
  dead: Trouble[];
  scroll: { views: number; fold: number; reached: { depth: number; views: number }[] } | null;
  heatmap: HeatmapData | null;
  settingsUrl: string | null;
};

const plural = (n: number, one: string) => `${int(n)} ${one}${n === 1 ? "" : "s"}`;

export default function Clicks(props: Props) {
  const { enabled, ignoredFilters, sample, summary: s, elements, rage, dead, scroll, settingsUrl } = props;

  return (
    <AppShell
      shell={props}
      title="Clicks & scrolling"
      intro="What visitors click, where their clicks go wrong and how far down the page they get. It records which element was clicked, never the text on the page or anything typed."
    >
      {!enabled || !s || !scroll ? (
        <Empty>
          Clicks and scrolling aren&rsquo;t recorded for this site.{" "}
          {settingsUrl ? (
            <AppLink href={settingsUrl} className="underline">
              Turn it on in the site settings
            </AppLink>
          ) : (
            "An admin can turn it on in the site settings"
          )}
          .
        </Empty>
      ) : (
        <>
          {ignoredFilters.length > 0 && (
            <Hint>
              Not filtered by {ignoredFilters.join(", ")}: clicks and scrolling can only be narrowed by device, page
              type, page and release.
            </Hint>
          )}
          {s.views === 0 ? (
            <Empty>
              Nothing recorded for this range and these filters yet. After recording is turned on, it can take about
              five minutes to reach visitors. Your snippet stays the same.
            </Empty>
          ) : (
            <Report props={props} s={s} scroll={scroll} elements={elements} rage={rage} dead={dead} sample={sample} />
          )}
        </>
      )}
    </AppShell>
  );
}

function Report({
  props,
  s,
  scroll,
  elements,
  rage,
  dead,
  sample,
}: {
  props: Props;
  s: NonNullable<Props["summary"]>;
  scroll: NonNullable<Props["scroll"]>;
  elements: Element[];
  rage: Trouble[];
  dead: Trouble[];
  sample: number;
}) {
  return (
    <>
      {isLow(s.views) && (
        <Card role="note" className="px-4 py-3 text-sm">
          <p>
            <strong>Not enough yet.</strong> This is based on {plural(s.views, "page view")}, so one visitor can change
            it a lot. Wait for at least 50, or pick a longer range.
          </p>
        </Card>
      )}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Page views recorded"
          value={int(s.views)}
          detail={
            sample < 1 ? `About ${share(sample, 1)} of page views are recorded` : "Everything below is based on these"
          }
        />
        <StatCard
          label="Page views with a click"
          value={share(s.clicked, s.views)}
          detail={`${plural(s.clicks, "click")} in ${plural(s.clicked, "page view")}`}
        />
        <StatCard
          label="Page views with rage clicks"
          value={share(s.rage, s.views)}
          detail={`${int(s.rage)} of ${plural(s.views, "page view")}`}
        />
        <StatCard
          label="Page views with a dead click"
          value={share(s.dead, s.views)}
          detail={`${int(s.dead)} of ${plural(s.views, "page view")}, a best guess`}
        />
      </div>

      {props.heatmap && <Heatmap data={props.heatmap} filters={props.filters} />}

      <Section
        title="Rage clicks"
        description="Several quick clicks in the same spot, often because something is slow or broken. Most page views affected first."
      >
        <TroubleTable rows={rage} props={props} none="No rage clicks in this range." clicksLabel="Rage clicks" />
      </Section>

      <Section
        title="Dead clicks"
        description="Clicks after which nothing on the page seemed to happen. This is a best guess: some pages respond in ways the script can't see, so try the element yourself before fixing it. Most page views affected first."
      >
        <TroubleTable rows={dead} props={props} none="No dead clicks in this range." clicksLabel="Dead clicks" />
      </Section>

      <Section
        title="Most clicked"
        description="The elements clicked in the most page views. The share is out of the page views of the same page type."
      >
        {elements.length === 0 ? (
          <Empty>No clicks in this range.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Element</TableHead>
                  <TableHead>Page type</TableHead>
                  <TableHead className="text-right">Clicks</TableHead>
                  <TableHead className="text-right">Page views that clicked it</TableHead>
                  <TableHead className="text-right">Share of page views</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {elements.map((e) => (
                  <TableRow key={`${e.template} ${e.selector}`}>
                    <ElementCell selector={e.selector} name={e.name} />
                    <TableCell>{e.template || "–"}</TableCell>
                    <TableCell className="text-right tabular-nums">{int(e.clicks)}</TableCell>
                    <TableCell className="text-right tabular-nums">{int(e.clicked)}</TableCell>
                    <TableCell className="text-right tabular-nums">{share(e.clicked, e.views)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Section>

      <Scrolling scroll={scroll} />
    </>
  );
}

function ElementCell({ selector, name }: { selector: string; name: string }) {
  return (
    <TableCell className="max-w-96 min-w-48 whitespace-normal">
      <ElementName selector={selector} name={name} />
    </TableCell>
  );
}

function TroubleTable({
  rows,
  props,
  none,
  clicksLabel,
}: {
  rows: Trouble[];
  props: Props;
  none: string;
  clicksLabel: string;
}) {
  if (rows.length === 0) return <Empty>{none}</Empty>;
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Element</TableHead>
            <TableHead>Page type</TableHead>
            <TableHead>Pages</TableHead>
            <TableHead className="text-right">{clicksLabel}</TableHead>
            <TableHead className="text-right">Page views affected</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={`${r.template} ${r.selector}`}>
              <ElementCell selector={r.selector} name={r.name} />
              <TableCell>{r.template || "–"}</TableCell>
              <TableCell className="max-w-80 min-w-40 whitespace-normal">
                <ul className="grid gap-0.5">
                  {r.pages.map((p) => (
                    <li key={p}>
                      <AppLink
                        href={withFilters(window.location.pathname, props.filters, { path: p })}
                        aria-label={homeLabel(p)}
                        className="inline-block min-h-6 min-w-6 py-0.5 break-all underline underline-offset-2"
                      >
                        {trimUrl(p, 60)}
                      </AppLink>
                    </li>
                  ))}
                </ul>
                {r.page_count > r.pages.length && <Hint>and {int(r.page_count - r.pages.length)} more</Hint>}
              </TableCell>
              <TableCell className="text-right tabular-nums">{int(r.clicks)}</TableCell>
              <TableCell className="text-right tabular-nums">{int(r.affected)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function Scrolling({ scroll }: { scroll: NonNullable<Props["scroll"]> }) {
  return (
    <Section
      title="How far down visitors get"
      description={
        scroll.views > 0 && (
          <>
            The share of page views that reached each part of the page, from {plural(scroll.views, "page view")}. A
            typical visitor sees the first {scroll.fold}% without scrolling. Pages differ in length, so pick a page type
            or a page for a clearer answer.
          </>
        )
      }
    >
      {scroll.views === 0 ? (
        <Empty>No page heights recorded in this range.</Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-32">Down the page</TableHead>
              <TableHead>Share of page views</TableHead>
              <TableHead className="text-right">Page views</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {scroll.reached.map((r) => (
              <TableRow key={r.depth}>
                <TableCell className="tabular-nums">{r.depth === 100 ? "100% (the end)" : `${r.depth}%`}</TableCell>
                <TableCell>
                  <div className="flex items-center gap-3">
                    <span className="w-12 shrink-0 text-right tabular-nums">{share(r.views, scroll.views)}</span>
                    <span aria-hidden className="h-3 flex-1 overflow-hidden rounded bg-muted">
                      <span
                        className="block h-full rounded"
                        style={{ width: `${(100 * r.views) / scroll.views}%`, background: "var(--s-inp)" }}
                      />
                    </span>
                  </div>
                </TableCell>
                <TableCell className="text-right tabular-nums">{int(r.views)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Section>
  );
}

function StatCard({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <Card className="gap-1 px-4 py-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-3xl font-semibold tracking-tight tabular-nums">{value}</div>
      <div className="text-xs text-muted-foreground">{detail}</div>
    </Card>
  );
}
