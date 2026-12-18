import { useState } from "react";
import { router, useForm } from "@inertiajs/react";
import { Download, ExternalLink, LoaderCircle } from "lucide-react";
import { AppShell } from "@/layouts/AppShell";
import { CheckField, Field, Hint, NativeSelect, Section } from "@/components/kit";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { ShellProps } from "@/lib/types";

type Brand = {
  agency: string;
  accent: string;
  contact: string;
  intro: string;
  logo: string | null;
  icon: string | null;
  dashboard: boolean;
  url: string;
};

type Props = ShellProps & {
  months: { value: string; label: string }[];
  month: string;
  previewUrl: string;
  pdfUrl: string;
  filename: string;
  brand: Brand | null;
};

function xsrf(): string {
  const m = document.cookie.match(/(?:^|;\s*)XSRF-TOKEN=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : "";
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Ask for the PDF, then poll until the worker has printed it and save it. */
async function downloadPdf(url: string, month: string, filename: string): Promise<void> {
  const headers = {
    Accept: "application/json",
    "Content-Type": "application/json",
    "X-XSRF-TOKEN": xsrf(),
    "X-Requested-With": "XMLHttpRequest",
  };
  const start = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({ month }),
    credentials: "same-origin",
  });
  if (!start.ok)
    throw new Error(
      start.status === 429 ? "Too many reports at once. Try again in a minute." : "Couldn’t start the report.",
    );
  const { url: poll } = (await start.json()) as { url: string };
  const until = Date.now() + 3 * 60 * 1000;
  while (Date.now() < until) {
    await wait(2500);
    const res = await fetch(poll, {
      headers: { Accept: "application/pdf, application/json" },
      credentials: "same-origin",
    });
    if (res.status === 202) continue;
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error ? `The PDF failed: ${body.error}` : "The PDF failed.");
    }
    const blob = await res.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    return;
  }
  throw new Error("The lab worker didn’t print the PDF in time. It may be busy with a long test; try again shortly.");
}

export default function Report(props: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const download = async () => {
    setBusy(true);
    setError("");
    try {
      await downloadPdf(props.pdfUrl, props.month, props.filename);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The PDF failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell
      shell={props}
      title="Client report"
      intro="A branded monthly report for clients: real-visitor results against the month before, trends, the busiest pages, lab tests with screenshots, releases and what to fix next."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <NativeSelect
            aria-label="Month"
            className="w-auto"
            value={props.month}
            onChange={(e) => router.get(window.location.pathname, { month: e.target.value }, { preserveScroll: true })}
          >
            {props.months.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </NativeSelect>
          <a
            href={props.previewUrl}
            target="_blank"
            rel="noreferrer"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            Open <ExternalLink />
          </a>
          <Button size="sm" onClick={download} disabled={busy}>
            {busy ? <LoaderCircle className="animate-spin" /> : <Download />} {busy ? "Printing…" : "Download PDF"}
          </Button>
        </div>
      }
    >
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="overflow-hidden rounded-xl border bg-[#e5e5ea]">
        <iframe key={props.previewUrl} src={props.previewUrl} title="Report preview" className="h-[80vh] w-full" />
      </div>
      <Hint>
        The PDF is printed by the lab worker’s Chrome, so it waits behind a lab test that’s already running (usually
        under a minute). Screenshots and filmstrips come from the latest lab test of the month for each page.
      </Hint>
      {props.brand && <BrandForm brand={props.brand} />}
    </AppShell>
  );
}

function BrandForm({ brand }: { brand: Brand }) {
  const form = useForm<{
    agency: string;
    accent: string;
    contact: string;
    intro: string;
    logo: File | null;
    remove_logo: boolean;
    icon: File | null;
    remove_icon: boolean;
    dashboard: boolean;
  }>({
    agency: brand.agency,
    accent: brand.accent,
    contact: brand.contact,
    intro: brand.intro,
    logo: null,
    remove_logo: false,
    icon: null,
    remove_icon: false,
    dashboard: brand.dashboard,
  });
  return (
    <Section
      title="Branding"
      description="Your agency’s name, colour and logo on every site’s report, and if you like on the dashboard, emails and alerts too. Admins only."
    >
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          form.post(brand.url, {
            forceFormData: true,
            preserveScroll: true,
            onSuccess: () => {
              form.setData({ ...form.data, logo: null, icon: null });
              // The name, icon and colours are in the page head, so load it again to show them.
              if (form.data.dashboard || brand.dashboard) window.location.reload();
            },
          });
        }}
      >
        <Field
          label="Agency name"
          htmlFor="b-agency"
          error={form.errors.agency}
          hint="Shown on the cover and in the footer when there’s no logo."
        >
          <Input
            id="b-agency"
            value={form.data.agency}
            placeholder="Acme Digital"
            onChange={(e) => form.setData("agency", e.target.value)}
          />
        </Field>
        <Field
          label="Accent colour"
          htmlFor="b-accent"
          error={form.errors.accent}
          hint="Used for the cover, headings and charts."
        >
          <div className="flex gap-2">
            <input
              type="color"
              aria-label="Pick a colour"
              value={form.data.accent}
              onChange={(e) => form.setData("accent", e.target.value)}
              className="h-9 w-12 cursor-pointer rounded-md border bg-transparent p-1"
            />
            <Input
              id="b-accent"
              value={form.data.accent}
              onChange={(e) => form.setData("accent", e.target.value)}
              className="font-mono"
            />
          </div>
        </Field>
        <Field
          label="Contact line"
          htmlFor="b-contact"
          error={form.errors.contact}
          hint="For example an email or website, on the cover."
        >
          <Input
            id="b-contact"
            value={form.data.contact}
            placeholder="hello@example.com"
            onChange={(e) => form.setData("contact", e.target.value)}
          />
        </Field>
        <Field
          label="Logo"
          htmlFor="b-logo"
          error={form.errors.logo}
          hint="PNG, JPG, WebP or SVG, up to 200 KB. A wide logo on a transparent background looks best."
        >
          <div className="flex items-center gap-3">
            {brand.logo && !form.data.remove_logo && (
              <img
                src={brand.logo}
                alt="Current logo"
                className="h-9 max-w-32 rounded border bg-white object-contain p-1"
              />
            )}
            <Input
              id="b-logo"
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              onChange={(e) => form.setData("logo", e.target.files?.[0] ?? null)}
            />
          </div>
          {brand.logo && (
            <CheckField id="b-remove" checked={form.data.remove_logo} onChange={(v) => form.setData("remove_logo", v)}>
              Remove the logo
            </CheckField>
          )}
        </Field>
        <Field
          label="Square icon"
          htmlFor="b-icon"
          error={form.errors.icon}
          hint="For the dashboard’s sidebar, the sign-in page and the browser tab. PNG, WebP or SVG, square, up to 100 KB. Without one, the standard mark is shown in your accent colour."
        >
          <div className="flex items-center gap-3">
            {brand.icon && !form.data.remove_icon && (
              <img src={brand.icon} alt="Current icon" className="size-9 rounded-lg border object-contain" />
            )}
            <Input
              id="b-icon"
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              onChange={(e) => form.setData("icon", e.target.files?.[0] ?? null)}
            />
          </div>
          {brand.icon && (
            <CheckField
              id="b-remove-icon"
              checked={form.data.remove_icon}
              onChange={(v) => form.setData("remove_icon", v)}
            >
              Remove the icon
            </CheckField>
          )}
        </Field>
        <div className="sm:col-span-2">
          <CheckField id="b-dashboard" checked={form.data.dashboard} onChange={(v) => form.setData("dashboard", v)}>
            Use this branding for the dashboard too
          </CheckField>
          <Hint>
            Replaces the PerfWatch name, mark and blue accent everywhere people see them: the sidebar, the sign-in page,
            the browser tab, emails and alerts. The accent is made lighter or darker where needed so it stays visible in
            light and dark mode.
          </Hint>
        </div>
        <Field
          label="Introduction"
          htmlFor="b-intro"
          error={form.errors.intro}
          className="sm:col-span-2"
          hint="Replaces the standard paragraph at the top of the summary page. Leave empty for the standard one."
        >
          <Textarea
            id="b-intro"
            rows={3}
            value={form.data.intro}
            onChange={(e) => form.setData("intro", e.target.value)}
          />
        </Field>
        <div className="sm:col-span-2">
          <Button type="submit" disabled={form.processing}>
            Save branding
          </Button>
        </div>
      </form>
    </Section>
  );
}
