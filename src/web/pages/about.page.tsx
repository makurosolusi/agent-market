/** About and privacy stub. The final privacy copy is owned by the writer task (PLAN §13, wave 4). */
export function AboutPage() {
  return (
    <div className="max-w-2xl space-y-4">
      <h1 className="text-2xl font-semibold">About agent-market</h1>
      <p>agent-market is the catalogue of Claude Code subagents that claude-manager hires from. Every version is signed, and claude-manager verifies the signature and checksum before it installs anything.</p>
      <h2 className="text-lg font-semibold">Privacy</h2>
      <p>Browsing needs no account. Downloads are counted without storing IP addresses. Signing in with GitHub is only needed to publish, review or comment. Full privacy details are coming soon.</p>
    </div>
  );
}
