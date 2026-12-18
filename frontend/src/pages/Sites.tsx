import { Plus, TriangleAlert } from "lucide-react";
import { PlainShell } from "@/layouts/PlainShell";
import { AppLink } from "@/components/app-link";
import { ErrorBox } from "@/components/flash";
import { Empty, Section } from "@/components/kit";
import { RatingPill } from "@/components/rating";
import { CardItem, CardList, LabelledPill, LinkRow, Views } from "@/components/tables";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CORE, LABELS, num, rating, value, type Thresholds } from "@/lib/fmt";
import type { Row } from "@/lib/types";

type Props = {
  sites: {
    id: number;
    name: string;
    origin: string;
    href: string;
    installHref: string;
    summary: Row | null;
    notices: number;
  }[];
  error: string | null;
  createUrl: string | null;
  thresholds: Thresholds;
};

/** "Passing", "Failing on INP", "Failing on LCP and CLS": the verdict says which metric to look at. */
function verdict(s: Row, thresholds: Thresholds) {
  const ratings = CORE.map((m) => rating(thresholds, m, s[m]));
  if (ratings.includes("none"))
    return { ratings, rating: "none" as const, text: num(s.views) ? "Not enough data" : "Waiting for data" };
  const failing = CORE.filter((_, i) => ratings[i] !== "good").map((m) => LABELS[m]);
  if (!failing.length) return { ratings, rating: "good" as const, text: "Passing" };
  return {
    ratings,
    rating: "poor" as const,
    text: `Failing on ${failing.length > 1 ? `${failing.slice(0, -1).join(", ")} and ${failing.at(-1)}` : failing[0]}`,
  };
}

export default function Sites({ sites, error, createUrl, thresholds }: Props) {
  return (
    <PlainShell
      section="sites"
      title="Sites"
      intro="How each site felt to real visitors over the last 7 days. A site passes when loading, responsiveness and visual stability are all good."
      actions={
        createUrl && (
          <Button asChild>
            <AppLink href={createUrl}>
              <Plus /> Add a site
            </AppLink>
          </Button>
        )
      }
    >
      {error && <ErrorBox errors={[`Can't reach ClickHouse: ${error}`]} />}
      <Section>
        {sites.length === 0 ? (
          <Empty>
            No sites yet.{" "}
            {createUrl ? (
              <>
                <AppLink className="text-primary hover:underline" href={createUrl}>
                  Add your first site
                </AppLink>{" "}
                to get a snippet for its pages.
              </>
            ) : (
              "An admin needs to add one."
            )}
          </Empty>
        ) : (
          <>
            <CardList className="sm:hidden">
              {sites.map((site) => {
                const s = site.summary ?? {};
                const v = verdict(s, thresholds);
                const waiting = !num(s.views);
                return (
                  <CardItem
                    key={site.id}
                    href={waiting ? site.installHref : site.href}
                    title={site.name}
                    aside={<RatingPill rating={v.rating}>{v.text}</RatingPill>}
                    meta={
                      <>
                        <span className="font-mono">{site.origin.replace(/^https?:\/\//, "")}</span> · <Views row={s} />{" "}
                        views
                      </>
                    }
                  >
                    {waiting && <span className="text-xs font-medium text-primary">Finish setup →</span>}
                    {v.rating !== "none" &&
                      CORE.map((m, i) => (
                        <LabelledPill key={m} label={LABELS[m]} rating={v.ratings[i]}>
                          {value(m, s[m])}
                        </LabelledPill>
                      ))}
                    {site.notices > 0 && (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-ni">
                        <TriangleAlert className="size-3" aria-hidden />
                        {site.notices} to look at
                      </span>
                    )}
                  </CardItem>
                );
              })}
            </CardList>
            <div className="hidden overflow-x-auto sm:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Site</TableHead>
                    <TableHead>
                      <span className="sm:hidden">Vitals</span>
                      <span className="hidden sm:inline">Core Web Vitals</span>
                    </TableHead>
                    <TableHead className="hidden text-right sm:table-cell">Page views</TableHead>
                    {CORE.map((m) => (
                      <TableHead key={m} className="hidden text-right md:table-cell">
                        {LABELS[m]}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {sites.map((site) => {
                    const s = site.summary ?? {};
                    const v = verdict(s, thresholds);
                    const waiting = !num(s.views);
                    return (
                      <LinkRow key={site.id} href={waiting ? site.installHref : site.href}>
                        <TableCell>
                          <AppLink href={site.href} className="font-medium hover:underline">
                            {site.name}
                          </AppLink>
                          <div className="max-w-[14rem] truncate font-mono text-xs text-muted-foreground sm:max-w-none">
                            {site.origin}
                          </div>
                          {site.notices > 0 && (
                            <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-ni/10 px-2 py-0.5 text-xs font-medium text-ni ring-1 ring-ni/30">
                              <TriangleAlert className="size-3" aria-hidden />
                              {site.notices} to look at
                            </span>
                          )}
                        </TableCell>
                        <TableCell>
                          <RatingPill rating={v.rating}>{v.text}</RatingPill>
                          {waiting && (
                            <AppLink
                              href={site.installHref}
                              className="ml-2 text-xs font-medium text-primary hover:underline"
                            >
                              Finish setup →
                            </AppLink>
                          )}
                        </TableCell>
                        <TableCell className="hidden text-right tabular-nums sm:table-cell">
                          <Views row={s} />
                        </TableCell>
                        {CORE.map((m) => (
                          <TableCell key={m} className="hidden text-right md:table-cell">
                            <RatingPill rating={rating(thresholds, m, s[m])}>{value(m, s[m])}</RatingPill>
                          </TableCell>
                        ))}
                      </LinkRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          </>
        )}
      </Section>
    </PlainShell>
  );
}
