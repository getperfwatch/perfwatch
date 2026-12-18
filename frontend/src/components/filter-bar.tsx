import { useId, useState } from "react";
import { Link, router } from "@inertiajs/react";
import { Check, Layers, Link2, ListFilter, Monitor, Smartphone, Tablet, X, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { filterQuery, withFilters } from "@/lib/filters";
import { valueName } from "@/lib/fmt";
import type { FilterProps } from "@/lib/types";
import { cn } from "@/lib/utils";

const ALL = "__all__";
const DIMENSIONS: [string, string][] = [
  ["device", "All devices"],
  ["type", "All page types"],
  ["browser", "All browsers"],
  ["country", "All countries"],
  ["currency", "All currencies"],
  ["conn", "All connections"],
  ["nav", "All navigations"],
  ["release", "All releases"],
  ["cache", "Any cache state"],
];

/** Always shown; the rest sit behind "More filters" until used. Device is buttons, not a dropdown. */
const PRIMARY = ["device", "type"];

/** Devices in a fixed order, so the buttons don't move about as data comes and goes. */
const DEVICES: [string, string, LucideIcon][] = [
  ["mobile", "Mobile", Smartphone],
  ["tablet", "Tablet", Tablet],
  ["desktop", "Desktop", Monitor],
];
const MORE_KEY = "pw.morefilters";

/** The site's own dimensions (PerfWatch.dimension), which arrive as "dim.plan" keys in the options. */
const customDimensions = (f: FilterProps): [string, string][] =>
  [...new Set([...Object.keys(f.options), ...Object.keys(f.active)])]
    .filter((k) => k.startsWith("dim."))
    .map((k) => [k, `All ${k.slice(4)}`]);

/** Range and dimension dropdowns; active filters show as removable chips. Every change is a new, shareable URL. */
export function FilterBar({ filters: f, path }: { filters: FilterProps; path: string }) {
  const [copied, setCopied] = useState(false);
  // ids for aria-labelledby; dimension keys such as "dim.plan" are safe in an id.
  const uid = useId();
  const go = (changes: Record<string, string | null>) =>
    router.get(path, filterQuery(f, changes), { preserveScroll: true, preserveState: false });

  const active = Object.entries(f.active);
  const [more, setMore] = useState(() => {
    try {
      return localStorage.getItem(MORE_KEY) === "1";
    } catch {
      return false;
    }
  });
  const toggleMore = () => {
    setMore(!more);
    try {
      localStorage.setItem(MORE_KEY, more ? "0" : "1");
    } catch {
      /* not remembered */
    }
  };

  // Only dimensions with a choice to make; a filter in use always shows.
  const usable = [...DIMENSIONS, ...customDimensions(f)].filter(
    ([key]) => (f.options[key] ?? []).length >= 2 || f.active[key] !== undefined,
  );
  const secondary = usable.filter(([key]) => !PRIMARY.includes(key));
  const hiddenActive = secondary.filter(([key]) => f.active[key] !== undefined).length;
  const shown = usable.filter(([key]) => PRIMARY.includes(key) || more || f.active[key] !== undefined);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={f.window ? "__window__" : f.range} onValueChange={(v) => go({ range: v })}>
          {/* A combobox isn't named by its contents: name it by a hidden label plus the value it shows (WCAG 4.1.2 and 2.5.3). */}
          <SelectTrigger
            size="sm"
            aria-labelledby={`${uid}-range ${uid}-range-v`}
            className="min-w-36 border-primary/40 font-medium"
          >
            <span id={`${uid}-range`} className="sr-only">
              Date range
            </span>
            <SelectValue id={`${uid}-range-v`} />
          </SelectTrigger>
          <SelectContent>
            {f.window && (
              <SelectItem value="__window__" disabled>
                {f.label}
              </SelectItem>
            )}
            {f.ranges.map((r) => (
              <SelectItem key={r.value} value={r.value}>
                {r.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {shown.some(([key]) => key === "device") && (
          <DeviceToggle
            values={f.options.device ?? []}
            current={f.active.device}
            label={f.labels.device ?? "Device"}
            onChange={(v) => go({ device: v })}
          />
        )}

        {shown
          .filter(([key]) => key !== "device")
          .map(([key, all]) => {
            const values = f.options[key] ?? [];
            const current = f.active[key];
            const list = current !== undefined && !values.includes(current) ? [...values, current] : values;
            return (
              <Select key={key} value={current ?? ALL} onValueChange={(v) => go({ [key]: v === ALL ? null : v })}>
                <SelectTrigger
                  size="sm"
                  aria-labelledby={`${uid}-${key} ${uid}-${key}-v`}
                  className={cn(current !== undefined && "border-primary/40 font-medium")}
                >
                  <span id={`${uid}-${key}`} className="sr-only">
                    {f.labels[key]}
                  </span>
                  <SelectValue id={`${uid}-${key}-v`} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>{all}</SelectItem>
                  {list.map((v) => (
                    <SelectItem key={v} value={v}>
                      {valueName(key, v)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            );
          })}

        {secondary.length > hiddenActive && (
          <Button variant="ghost" size="sm" className="text-muted-foreground" aria-expanded={more} onClick={toggleMore}>
            <ListFilter />
            {more ? "Fewer filters" : `More filters`}
          </Button>
        )}

        <Button
          variant="ghost"
          size="sm"
          className="ml-auto text-muted-foreground"
          title="Copy a link to this exact view, filters included"
          onClick={() =>
            navigator.clipboard.writeText(location.href).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1800);
            })
          }
        >
          {copied ? <Check /> : <Link2 />}
          {copied ? "Link copied" : "Copy link"}
        </Button>
      </div>

      {(active.length > 0 || f.window) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {f.window && (
            <Chip
              label="Time"
              value={f.label}
              href={withFilters(path, f, { range: f.range })}
              remove={`Back to ${f.ranges.find((r) => r.value === f.range)?.label.toLowerCase()}`}
            />
          )}
          {active
            .filter(([k]) => k !== "device")
            .map(([k, v]) => (
              <Chip
                key={k}
                label={f.labels[k] ?? k}
                value={valueName(k, v)}
                href={withFilters(path, f, { [k]: null })}
                remove={`Remove ${f.labels[k] ?? k} filter`}
              />
            ))}
          {active.length > 1 && (
            <Link
              href={withFilters(path, { ...f, active: {}, window: null })}
              className="px-1 text-xs text-muted-foreground underline-offset-2 hover:underline"
              preserveScroll
            >
              Clear all
            </Link>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * All / Mobile / Tablet / Desktop as one row of buttons, so the device in view is always visible and one click
 * away. A radio group to assistive tech (Radix ToggleGroup, arrow keys move between them).
 */
function DeviceToggle({
  values,
  current,
  label,
  onChange,
}: {
  values: string[];
  current: string | undefined;
  label: string;
  onChange: (v: string | null) => void;
}) {
  const known = DEVICES.filter(([v]) => values.includes(v) || v === current);
  // On a phone: words only and tighter, so all four fit a 320px screen without sideways scrolling.
  const item =
    "max-sm:px-2 max-sm:text-xs max-sm:[&_svg]:hidden data-[state=on]:bg-primary data-[state=on]:text-primary-foreground data-[state=on]:hover:bg-primary/90";
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      size="sm"
      className="max-w-full flex-wrap"
      aria-label={label}
      value={current ?? ALL}
      // Clicking the button that's already on sends "": stay where we are.
      onValueChange={(v) => v && v !== (current ?? ALL) && onChange(v === ALL ? null : v)}
    >
      <ToggleGroupItem value={ALL} className={item}>
        <Layers aria-hidden />
        All devices
      </ToggleGroupItem>
      {known.map(([v, name, Icon]) => (
        <ToggleGroupItem key={v} value={v} className={item}>
          <Icon aria-hidden />
          {name}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

function Chip({ label, value, href, remove }: { label: string; value: string; href: string; remove: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border bg-secondary/60 py-0.5 pr-1 pl-2.5 text-xs">
      <span className="text-muted-foreground">{label}:</span>
      <strong className="font-medium">{value}</strong>
      <Link
        href={href}
        preserveScroll
        aria-label={remove}
        title={remove}
        className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <X className="size-3" />
      </Link>
    </span>
  );
}
