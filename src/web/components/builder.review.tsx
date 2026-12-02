import { useState, type ReactNode } from "react";
import { Icons } from "@/lib/icons.ts";
import { STEP_LABEL, STEP_OF, type Finding, type Step } from "@/lib/builder.form.ts";
import { agentHref, loginHref } from "@/lib/path.route.ts";
import { FindingList, StepSection } from "@/components/builder.fields.tsx";
import { ghostBtn, primaryBtn } from "@/components/builder.start.tsx";

/** Last step: every finding grouped by the step that fixes it, then the action (publish or save). Warnings send the bot to review. */
export function ReviewSection({ title = "Review & publish", findings, checking, signedIn, quality, reviewReasons, onGo, children }: {
  title?: string; findings: Finding[]; checking: boolean; signedIn: boolean; quality: number | null; reviewReasons: string[]; onGo: (s: Step) => void; children: ReactNode;
}) {
  const steps = [...new Set(findings.map((f) => STEP_OF[f.field]))];
  return (
    <StepSection title={title} intro="The market checks every bot for quality and safety. Fix anything marked “Must fix”; items marked “Review” are allowed but a moderator looks first.">
      <div aria-live="polite" className="space-y-3">
        {!signedIn && <p className="rounded-md bg-muted p-3 text-sm">The full safety scan runs when you sign in. Your work is saved in this browser.</p>}
        {checking && <p className="text-sm text-muted-foreground">Checking…</p>}
        {!checking && findings.length === 0 && <p className="flex items-center gap-2 text-sm text-ok"><Icons.published aria-hidden className="size-4" />No problems found.</p>}
        {steps.map((s) => (
          <div key={s} className="rounded-xl border p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium">{STEP_LABEL[s]}</p>
              {s !== "review" && <button type="button" onClick={() => onGo(s)} className={ghostBtn}>Fix in {STEP_LABEL[s]}</button>}
            </div>
            <FindingList findings={findings.filter((f) => STEP_OF[f.field] === s)} />
          </div>
        ))}
        {quality !== null && <p className="text-sm text-muted-foreground">Quality score {quality}/100 (specific description, structured prompt, few tools).</p>}
        {reviewReasons.length > 0 && <p className="text-sm text-warn">A moderator will review it first: {reviewReasons.join(", ")}.</p>}
      </div>
      {children}
    </StepSection>
  );
}

export const blockingCount = (fs: Finding[]) => fs.filter((f) => f.blocking).length;
export const fixLabel = (n: number, verb: string) => `Fix ${n} problem${n > 1 ? "s" : ""} to ${verb}`;

/** Create mode's action: Publish 1.0.0, disabled while anything blocks; signed-out authors get a sign-in link. */
export function PublishAction({ signedIn, blocking, checking, busy, error, onPublish }: {
  signedIn: boolean; blocking: number; checking: boolean; busy: boolean; error: string | null; onPublish: () => void;
}) {
  return (
    <>
      {error && <p role="alert" className="flex items-start gap-2 rounded-md bg-danger-bg p-3 text-sm text-danger"><Icons.error aria-hidden className="mt-0.5 size-4 shrink-0" />{error}</p>}
      {signedIn
        ? <button type="button" onClick={onPublish} disabled={busy || checking || blocking > 0} className={primaryBtn}><Icons.publish aria-hidden className="size-4" />{busy ? "Publishing…" : checking ? "Checking…" : blocking ? fixLabel(blocking, "publish") : "Publish version 1.0.0"}</button>
        : <a href={loginHref("/build")} className={primaryBtn}><Icons.signIn aria-hidden className="size-4" />Sign in to publish</a>}
    </>
  );
}

/** After publishing: listed, or "In review" when it was queued (first-time authors, review reasons). */
export function Published({ id, status, onAnother }: { id: string; status: string; onAnother: () => void }) {
  const review = status === "review";
  return (
    <div role="status" className="mx-auto max-w-xl space-y-3 rounded-xl border bg-card p-6 text-center">
      {review ? <Icons.review aria-hidden className="mx-auto size-10 text-warn" /> : <Icons.published aria-hidden className="mx-auto size-10 text-ok" />}
      <h1 className="text-2xl font-semibold">{review ? "In review" : "Published"}</h1>
      <p className="text-muted-foreground">{review
        ? "A moderator checks new authors' first bots and anything the scan flagged. You will see it listed once approved; track it under Profile → My bots."
        : "Your bot is listed in the market."}</p>
      <div className="flex flex-wrap justify-center gap-2">
        <a href={agentHref(id)} className={primaryBtn}><Icons.view aria-hidden className="size-4" />{review ? `Open ${id}` : "Open"}</a>
        {!review && <ShareLink id={id} />}
        <a href="/profile/bots" className={ghostBtn}><Icons.profile aria-hidden className="size-4" />My bots</a>
        <button type="button" onClick={onAnother} className={ghostBtn}><Icons.build aria-hidden className="size-4" />Create another</button>
      </div>
    </div>
  );
}

/** Copies the bot's public link; the label says when the browser refused (the link stays openable via Open). */
function ShareLink({ id }: { id: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${location.origin}${agentHref(id)}`);
      setState("copied");
    } catch (err) {
      console.warn(`copy share link for ${id} failed`, err);
      setState("failed");
    }
  };
  return <button type="button" onClick={copy} className={ghostBtn}><Icons.share aria-hidden className="size-4" />{state === "copied" ? "Link copied" : state === "failed" ? "Copy failed" : "Share link"}</button>;
}
