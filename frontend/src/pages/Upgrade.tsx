import { useState } from "react";
import { usePage } from "@inertiajs/react";
import { ArrowUpCircle, CircleCheck, ExternalLink, RefreshCw } from "lucide-react";
import { ErrorBox } from "@/components/flash";
import { CopyBlock, Empty, Hint, PostButton, Section } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { PlainShell } from "@/layouts/PlainShell";
import type { SharedProps } from "@/lib/types";
import { cn } from "@/lib/utils";

type Release = { version: string; name: string; published_at: string | null; url: string | null; html: string };

type Props = {
  release: {
    current: string;
    currentBase: string | null;
    ahead: number;
    latest: string | null;
    available: boolean | null;
    checkedAt: string | null;
    checkEnabled: boolean;
    repo: string;
    newer: Release[];
  };
  urls: { check: string; changelog: string };
};

/** Rendered markdown (release notes, the changelog). There's no typography plugin, so it's styled here. */
const PROSE = cn(
  "min-w-0 text-sm leading-relaxed break-words",
  "[&_h1]:hidden [&_h2]:mt-5 [&_h2]:mb-2 [&_h2]:text-base [&_h2]:font-semibold [&_h2:first-child]:mt-0 [&_h3]:mt-4 [&_h3]:mb-1.5 [&_h3]:font-semibold",
  "[&_p]:my-2 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-0.5",
  "[&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2",
  "[&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:font-mono [&_code]:text-xs [&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-3",
);

const date = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : null;
const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default function Upgrade({ release: r, urls }: Props) {
  const { errors } = usePage<SharedProps>().props;
  const known = r.currentBase !== null;

  return (
    <PlainShell
      section="upgrade"
      title="Upgrade"
      intro="Which version of PerfWatch this is, what’s new since, and how to update. PerfWatch asks GitHub once a day whether a newer release is out; nothing about this install is sent."
    >
      <ErrorBox errors={[errors.upgrade]} />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3">
        <div className="flex items-center gap-3">
          {r.available ? (
            <ArrowUpCircle className="size-6 shrink-0 text-primary" aria-hidden />
          ) : (
            <CircleCheck className="size-6 shrink-0 text-muted-foreground" aria-hidden />
          )}
          <div>
            <div className="font-semibold">{headline(r)}</div>
            <div className="text-xs text-muted-foreground">
              Running <span className="font-mono">{r.current}</span>
              {r.ahead > 0 && ` (${r.ahead} commit${r.ahead === 1 ? "" : "s"} after ${r.currentBase})`}
              {r.latest && (
                <>
                  {" · "}latest release <span className="font-mono">{r.latest}</span>
                </>
              )}
              {" · "}
              {r.checkedAt ? `checked ${when(r.checkedAt)}` : "not checked yet"}
              {!r.checkEnabled && " · daily check turned off (UPDATE_CHECK=false)"}
            </div>
          </div>
        </div>
        <PostButton url={urls.check}>
          <RefreshCw />
          Check now
        </PostButton>
      </div>

      {!known && (
        <Hint>
          This build doesn’t know its version (it shows “{r.current}”), so PerfWatch can’t tell whether it’s behind.
          Builds from the published images, <code className="font-mono text-xs">make deploy</code> and the installers’{" "}
          <code className="font-mono text-xs">--build</code> all record it.
        </Hint>
      )}

      {r.newer.length > 0 && (
        <Section
          title={
            r.newer.length === 1
              ? "What’s new in the update"
              : `What’s new in the ${r.newer.length} releases since yours`
          }
          description="Newest first. Read these before updating: a release may ask for a step of its own."
        >
          <div className="divide-y">
            {r.newer.map((n) => (
              <article key={n.version} className="py-4 first:pt-0 last:pb-0">
                <header className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <h3 className="font-semibold">
                    {n.name === n.version || n.name === `v${n.version}` ? `PerfWatch ${n.version}` : n.name}
                  </h3>
                  {date(n.published_at) && (
                    <span className="text-xs text-muted-foreground">{date(n.published_at)}</span>
                  )}
                  {n.url && (
                    <a
                      href={n.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                    >
                      On GitHub <ExternalLink className="size-3" aria-hidden />
                    </a>
                  )}
                </header>
                {n.html ? (
                  <div className={PROSE} dangerouslySetInnerHTML={{ __html: n.html }} />
                ) : (
                  <p className="text-sm text-muted-foreground">No notes for this release.</p>
                )}
              </article>
            ))}
          </div>
        </Section>
      )}

      <HowToUpdate version={r.available ? r.latest : null} />
      <Changelog url={urls.changelog} />
    </PlainShell>
  );
}

function headline(r: Props["release"]) {
  if (r.available) return `PerfWatch ${r.latest} is out`;
  if (r.available === false) return "You’re on the latest release";
  if (!r.checkedAt) return "Not checked for updates yet";
  if (!r.latest) return "No releases published yet";
  return `Latest release is ${r.latest}`;
}

const INSTALLS = [
  {
    key: "server",
    label: "Server set up with setup-server.sh",
    note: "Pulls the code and the new images, then restarts. Add --build if you build from source.",
    cmd: (host: string) => `cd /opt/perfwatch && git pull && ./deploy/setup-server.sh ${host}`,
  },
  {
    key: "install",
    label: "Installed with install.sh",
    note: "Run from the folder you installed into. If you only want the new images, docker compose pull && docker compose up -d does it.",
    cmd: (_host: string, origin: string) => `git pull && ./install.sh --url ${origin}`,
  },
  {
    key: "dev",
    label: "Deployed from a checkout with make deploy",
    note: "Ships the commit you have checked out over SSH, so check out the release tag first.",
    cmd: (_host: string, _origin: string, version: string | null) =>
      version ? `git fetch --tags && git checkout v${version} && make deploy` : "make deploy",
  },
] as const;

function HowToUpdate({ version }: { version: string | null }) {
  const host = window.location.host;
  const origin = window.location.origin;
  return (
    <Section
      title="How to update"
      description="Updating takes the dashboard down for a minute while it restarts. Data is kept, and database changes run on their own as it starts. Run the command for the way you installed PerfWatch."
    >
      <div className="grid gap-4">
        {INSTALLS.map((i) => (
          <div key={i.key} className="grid gap-1.5">
            <div className="text-sm font-medium">{i.label}</div>
            <CopyBlock text={i.cmd(host, origin, version)} />
            <p className="text-xs text-muted-foreground">{i.note}</p>
          </div>
        ))}
        <div className="grid gap-1.5">
          <div className="text-sm font-medium">Portainer</div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Open the stack and choose <strong>Pull and redeploy</strong> with <strong>Re-pull image</strong> turned on.
            If the stack pins a version with <code className="font-mono">PERFWATCH_VERSION</code>, change it to{" "}
            {version ? <code className="font-mono">{version}</code> : "the new version"} first.
          </p>
        </div>
      </div>
    </Section>
  );
}

function Changelog({ url }: { url: string }) {
  const [html, setHtml] = useState<string | null>(null);
  const [state, setState] = useState<"closed" | "loading" | "open" | "failed">("closed");

  const open = async () => {
    if (html !== null) return setState("open");
    setState("loading");
    try {
      const res = await fetch(url, { headers: { Accept: "application/json" }, credentials: "same-origin" });
      if (!res.ok) throw new Error(String(res.status));
      setHtml((await res.json()).html ?? "");
      setState("open");
    } catch {
      setState("failed");
    }
  };

  return (
    <Section
      title="Changelog"
      description="Everything that changed in each release, including the ones you already have."
      action={
        state === "open" ? (
          <Button variant="outline" size="sm" onClick={() => setState("closed")}>
            Hide
          </Button>
        ) : (
          <Button variant="outline" size="sm" onClick={open} disabled={state === "loading"}>
            {state === "loading" ? "Loading…" : "Show changelog"}
          </Button>
        )
      }
    >
      {state === "failed" && <ErrorBox errors={["Couldn’t load the changelog. Try again."]} />}
      {state === "open" &&
        (html ? (
          <div className={PROSE} dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <Empty>No changelog in this build.</Empty>
        ))}
    </Section>
  );
}
