import { AppShell } from "@/layouts/AppShell";
import { Empty, Section, Stat } from "@/components/kit";
import { ScriptsTable } from "@/components/tables";
import { SHAPE, TEXT } from "@/components/rating";
import { int, num } from "@/lib/fmt";
import type { Row, ShellProps } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Third parties in warm tones in fixed order, your own code in the primary blue. */
const THIRD = ["#c8312b", "#d0632c", "#d08a2c", "#b8a12a", "#8b74d6", "#6f6f69"];

export default function ThirdParties(props: ShellProps & { scripts: Row[] }) {
  const { scripts, thresholds } = props;
  const third = scripts.filter((s) => num(s.third_party));
  const totalMs = Math.max(
    1,
    scripts.reduce((a, s) => a + num(s.script_ms), 0),
  );
  const share = Math.round((100 * third.reduce((a, s) => a + num(s.script_ms), 0)) / totalMs);
  const r = share >= 50 ? "poor" : share >= 25 ? "ni" : "good";
  const top = scripts.slice(0, 6);

  return (
    <AppShell
      shell={props}
      title="Scripts & third parties"
      intro="Which scripts run when visitors click, tap or type, measured with Long Animation Frames in Chromium browsers. Long scripts here are the usual cause of poor INP."
    >
      {scripts.length === 0 ? (
        <Section>
          <Empty>No script attribution yet. It needs Chromium visitors who interact with the page.</Empty>
        </Section>
      ) : (
        <>
          <Section>
            <div className="flex flex-wrap gap-x-12 gap-y-4">
              <Stat label="Script time from third parties">
                <span className={cn(TEXT[r])}>
                  {share}% <span className="text-base">{SHAPE[r]}</span>
                </span>
              </Stat>
              <Stat label="Third-party hosts seen">{third.length}</Stat>
              <Stat label="Slow interactions with a third-party script on top">
                {int(third.reduce((a, s) => a + num(s.slow), 0))}
              </Stat>
            </div>
            <div
              className="mt-5 flex h-8 w-full gap-0.5 overflow-hidden rounded-md"
              role="img"
              aria-label={top.map((s) => `${s.host} ${Math.round((100 * num(s.script_ms)) / totalMs)}%`).join(", ")}
            >
              {top.map((s, i) => {
                const w = (100 * num(s.script_ms)) / totalMs;
                return (
                  <div
                    key={String(s.host)}
                    className="flex min-w-0 items-center justify-center overflow-hidden px-1 text-[0.7rem] font-medium whitespace-nowrap text-white"
                    style={{ width: `${w}%`, background: num(s.third_party) ? THIRD[i] : "var(--s-lcp)" }}
                    title={`${s.host}: ${Math.round(w)}%`}
                  >
                    {w > 10 ? s.host : ""}
                  </div>
                );
              })}
            </div>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              {top.map((s, i) => (
                <span key={String(s.host)} className="inline-flex items-center gap-1.5">
                  <span
                    className="size-2.5 rounded-[3px]"
                    style={{ background: num(s.third_party) ? THIRD[i] : "var(--s-lcp)" }}
                  />
                  {s.host} · {Math.round((100 * num(s.script_ms)) / totalMs)}%{num(s.third_party) ? "" : " (yours)"}
                </span>
              ))}
            </div>
          </Section>
          <Section title="All script hosts">
            <ScriptsTable scripts={scripts} thresholds={thresholds} />
          </Section>
        </>
      )}
    </AppShell>
  );
}
