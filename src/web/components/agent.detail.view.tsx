import { useState } from "react";
import type { AgentDetail } from "../../contract/contract.types.ts";
import type { Comment, Hirer, Review } from "@/lib/market.types.ts";
import { compactCount, shortDate } from "@/lib/format.ts";
import { AgentIcon } from "@/components/agent.icon.tsx";
import { Rating } from "@/components/rating.tsx";
import { RiskBadge } from "@/components/risk.badge.tsx";
import { VersionList } from "@/components/version.list.tsx";
import { AgentPacks } from "@/components/agent.packs.tsx";
import { FeedbackSections } from "@/components/feedback.sections.tsx";
import type { Me } from "@/lib/account.client.ts";
import { HirePanel } from "@/components/hire.panel.tsx";
import { BundleFiles, CodeWarning } from "@/components/bundle.files.tsx";
import { ReportButton } from "@/components/report.button.tsx";

export interface DetailExtras { reviews: Review[]; comments: Comment[]; hirers: Hirer[] }

const H2 = "mb-2 text-base font-semibold";

/** Agent detail layout (presentational: data in, markup out). */
export function AgentDetailView({ agent, extras, marketUrl, me = null, canWrite = true }: { agent: AgentDetail; extras: DetailExtras; marketUrl: string; me?: Me | null; canWrite?: boolean }) {
  const unavailable = agent.versions.length > 0 && agent.versions.every((v) => v.yanked);
  const files = agent.files ?? agent.versions.find((v) => v.version === agent.latestVersion)?.files;
  const [rating, setRating] = useState(agent.rating); // refreshed from the API after a review
  return (
    <article className="grid gap-6 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0 space-y-6">
        <header className="flex items-start gap-4">
          <AgentIcon icon={agent.icon} size={96} title={agent.title} />
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold break-words">{agent.title}</h1>
            <p className="text-sm text-muted-foreground">
              by {agent.author.handle}{agent.author.verified && <span className="ml-1 text-ok">· verified</span>}
            </p>
            <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span className="rounded-sm bg-muted px-2 py-0.5 text-xs">{agent.category}</span>
              <span>{compactCount(agent.downloads)} downloads</span>
              <Rating average={rating.average} count={rating.count} />
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Created {shortDate(agent.createdAt)} · Updated {shortDate(agent.updatedAt)} · v{agent.latestVersion} · {agent.license}
            </p>
          </div>
        </header>

        {unavailable && (
          <p role="alert" className="rounded-xl bg-danger-bg p-4 text-sm text-danger">This bot has no available version: every version was yanked, so it cannot be hired.</p>
        )}

        <section aria-labelledby="purpose-h">
          <h2 id="purpose-h" className={H2}>Purpose</h2>
          <p className="whitespace-pre-wrap break-words">{agent.summary}</p>
        </section>

        {agent.persona && (
          <section aria-labelledby="persona-h">
            <h2 id="persona-h" className={H2}>Persona</h2>
            <p className="whitespace-pre-wrap break-words">{agent.persona}</p>
          </section>
        )}

        {files?.length ? <CodeWarning /> : null}

        <section aria-labelledby="skills-h">
          <h2 id="skills-h" className={H2}>Skills</h2>
          {agent.tags.length ? (
            <ul className="flex flex-wrap gap-2">{agent.tags.map((t) => <li key={t} className="rounded-sm bg-muted px-2 py-1 text-xs">{t}</li>)}</ul>
          ) : <p className="text-sm text-muted-foreground">No tags.</p>}
        </section>

        <section aria-labelledby="tools-h">
          <h2 id="tools-h" className={H2}>Tools it can use</h2>
          <ul className="flex flex-wrap gap-2">{agent.requires.tools.map((t) => <RiskBadge key={t} tool={t} />)}</ul>
          {(agent.requires.mcpServers.length > 0 || agent.requires.claudeCode) && (
            <p className="mt-2 text-sm text-muted-foreground">
              {agent.requires.mcpServers.length > 0 && <>Needs MCP servers: {agent.requires.mcpServers.join(", ")}. </>}
              {agent.requires.claudeCode && <>Claude Code {agent.requires.claudeCode}.</>}
            </p>
          )}
        </section>

        {files?.length ? (
          <section aria-labelledby="files-h">
            <h2 id="files-h" className={H2}>Files</h2>
            <BundleFiles agentId={agent.id} version={agent.latestVersion} files={files} />
          </section>
        ) : null}

        <AgentPacks id={agent.id} />

        <section aria-labelledby="versions-h">
          <h2 id="versions-h" className={H2}>Versions</h2>
          <VersionList versions={agent.versions} />
        </section>

        <FeedbackSections agentId={agent.id} authorHandle={agent.author.handle} me={me} reviews={extras.reviews} comments={extras.comments} onRating={setRating} canWrite={canWrite} />
      </div>

      <aside className="min-w-0 space-y-4">
        {!unavailable && <HirePanel id={agent.id} marketUrl={marketUrl} />}
        <ReportButton kind="agent" target={agent.id} label="Report this agent" />
        {extras.hirers.length > 0 && (
          <section aria-labelledby="hirers-h" className="rounded-xl border bg-card p-4">
            <h2 id="hirers-h" className="font-semibold">Hired by</h2>
            <ul className="mt-2 flex flex-wrap gap-2 text-sm">{extras.hirers.map((h) => <li key={h.handle} className="rounded-sm bg-muted px-2 py-1">{h.handle}</li>)}</ul>
          </section>
        )}
        {(agent.homepage || agent.repository) && (
          <p className="space-y-1 text-sm">
            {agent.homepage && <a className="block break-all underline" href={agent.homepage} rel="noopener noreferrer nofollow">Homepage</a>}
            {agent.repository && <a className="block break-all underline" href={agent.repository} rel="noopener noreferrer nofollow">Repository</a>}
          </p>
        )}
      </aside>
    </article>
  );
}
