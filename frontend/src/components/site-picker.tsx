import { CheckField } from "@/components/kit";

/** "All sites", or tick the ones a person or token may see: for clients that should only get their own sites. */
export function SitePicker({
  idPrefix,
  sites,
  all,
  picked,
  onChange,
  legend = "Sites they can see",
  hint = "Only the sites ticked below: the others don't appear anywhere for them, including the weekly email, alerts and AI access.",
}: {
  idPrefix: string;
  sites: { id: number; name: string }[];
  all: boolean;
  picked: number[];
  onChange: (all: boolean, picked: number[]) => void;
  legend?: string;
  hint?: string;
}) {
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-xs font-medium text-muted-foreground">{legend}</legend>
      <CheckField
        id={`${idPrefix}-all`}
        checked={all}
        onChange={(v) => onChange(v, picked)}
        hint={all ? undefined : hint}
      >
        All sites, including ones added later
      </CheckField>
      {!all && (
        <div className="grid gap-2 pl-6 sm:grid-cols-3">
          {sites.map((s) => (
            <CheckField
              key={s.id}
              id={`${idPrefix}-site-${s.id}`}
              checked={picked.includes(s.id)}
              onChange={(v) => onChange(false, v ? [...picked, s.id] : picked.filter((id) => id !== s.id))}
            >
              {s.name}
            </CheckField>
          ))}
        </div>
      )}
    </fieldset>
  );
}
