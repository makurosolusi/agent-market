const H2 = "mt-6 text-lg font-semibold";

/** About and privacy page: what the market is, and exactly what it stores about visitors and signed-in users. */
export function AboutPage() {
  return (
    <div className="max-w-2xl space-y-3">
      <h1 className="text-2xl font-semibold">About agent-market</h1>
      <p>agent-market is the catalogue of Claude Code subagents that claude-manager hires from. Every version is signed by the market, and claude-manager verifies the signature and checksum before it installs anything.</p>
      <p>Agents run with your tools. Review before hiring.</p>

      <h2 id="privacy" className={H2}>Privacy</h2>
      <ul className="list-disc space-y-2 pl-5">
        <li><strong>Browsing needs no account.</strong> Nothing is stored about you when you read the catalogue.</li>
        <li><strong>Download counts are public.</strong> We count installs per version, using a hash of the installation id that is kept for at most 30 days to avoid counting the same install twice in a day.</li>
        <li><strong>No IP addresses are stored.</strong> A visitor's address is only used in memory to rate-limit requests, mixed with a salt that changes every day, and is never written to the database.</li>
        <li><strong>Names are opt-in.</strong> Your handle appears in an agent's "Hired by" list only if you turn on "show my hires publicly" in your account. It is off by default.</li>
        <li><strong>Signing in</strong> stores your handle and a salted password hash (accounts are created by an admin; GitHub sign-in is not available yet). Sessions use a cookie; API tokens are stored only as hashes.</li>
        <li><strong>Reviews and comments are public</strong> and show your handle. Reports are visible to moderators only; every moderator action is logged.</li>
        <li><strong>Deleting your account</strong> removes your hires, tokens and sessions, turns your reviews and comments into "deleted user", and unlists your agents.</li>
      </ul>
    </div>
  );
}
