import type { Database } from "bun:sqlite";
import type { AuthDeps } from "../auth/auth.routes.ts";
import { handleAuth } from "../auth/auth.routes.ts";
import { handleAvatar } from "../auth/avatar.store.ts";
import type { AuthStore } from "../auth/auth.store.ts";
import type { Signer } from "../signing/key.store.ts";
import { writeLimits, type WriteLimits } from "../auth/write.limit.ts";
import type { RateLimiter } from "../auth/rate.limit.ts";
import { handleBuilder } from "../builder/builder.api.ts";
import type { BuilderConfig } from "../builder/builder.limits.ts";
import type { FetchLike } from "../builder/builder.service.ts";
import { handleIcons } from "../icons/icons.api.ts";
import { CursorError } from "../db/index.ts";
import { handleAdmin } from "../publish/admin.api.ts";
import { handleMyAgents } from "../publish/my.agents.api.ts";
import { handlePublish } from "../publish/publish.api.ts";
import { authorApi, feedbackApi, isFeedbackKind } from "../social/feedback.read.api.ts";
import { handleSocial } from "../social/feedback.write.api.ts";
import { agentDetailApi, listAgentsApi } from "./agents.api.ts";
import { apiError, badParam, notFound } from "./api.errors.ts";
import { indexApi } from "./index.api.ts";
import { handleMe } from "./me.api.ts";
import { fileApi, manifestApi } from "./versions.api.ts";
import { wellKnownApi, type MarketInfo } from "./wellknown.api.ts";

export interface AppDeps {
  db: Database;
  signer: Signer;
  store: AuthStore;
  /** null when GitHub OAuth is not configured: /auth and /v1/me answer 503. */
  auth: AuthDeps | null;
  info: MarketInfo;
  now?: () => number;
  /** Per-user write caps; defaults to WRITE_CAPS. */
  limits?: WriteLimits;
  /** Builder settings; null/omitted = POST /v1/builder/draft answers 503 builder_disabled. */
  builder?: BuilderConfig | null;
  /** Fetch used for the model call (stubbed in tests); defaults to the global fetch. */
  builderFetch?: FetchLike;
  /** Burst limiter for drafts (plan: 3 per minute per user). */
  builderLimiter?: RateLimiter;
  /** Where sanitised PNG icons live (<data dir>/icons); omitted = icon routes are off. */
  iconsDir?: string;
}

const READ = new Set(["GET", "HEAD"]);

/** The whole HTTP surface except the web UI. `ip` comes from server.requestIP (behind Caddy: forwarded header). */
export function createApp(d: AppDeps) {
  const now = d.now ?? Date.now;
  const limits = d.limits ?? writeLimits();

  async function route(req: Request, ip: string): Promise<Response> {
    const path = new URL(req.url).pathname;
    if (path.startsWith("/assets/avatars/") && d.auth?.avatarsDir) return (await handleAvatar(req, d.auth.avatarsDir)) ?? notFound("Unknown route");
    if (path.startsWith("/assets/icons/") && d.iconsDir) {
      // Serving needs no sign-in, so it must work when OAuth is not configured.
      const cfg = d.auth?.cfg ?? { origin: d.info.url, githubClientId: "", githubClientSecret: "", sessionTtlMs: 0 };
      return (await handleIcons(req, { cfg, store: d.store, dir: d.iconsDir, now })) ?? notFound("Unknown route");
    }
    if (path.startsWith("/auth/") || path === "/v1/me" || path.startsWith("/v1/me/")) {
      if (!d.auth) return apiError(503, "auth_disabled", "Sign-in is not configured on this market");
      return (path.startsWith("/auth/") ? await handleAuth(req, ip, d.auth) : (await handleMe(req, d.auth)) ?? handleMyAgents(req, { db: d.db, cfg: d.auth.cfg, store: d.store, now })) ?? notFound("Unknown route");
    }
    if (path.startsWith("/v1/") && (!READ.has(req.method) || path.startsWith("/v1/admin/"))) {
      if (!d.auth) return apiError(503, "auth_disabled", "Sign-in is not configured on this market");
      const pd = { db: d.db, signer: d.signer, cfg: d.auth.cfg, store: d.store, now, limits };
      const bd = { db: d.db, cfg: pd.cfg, store: d.store, builder: d.builder ?? null, fetch: d.builderFetch ?? ((u: string, i: RequestInit) => fetch(u, i)), limiter: d.builderLimiter, now };
      const res = (await handlePublish(req, pd)) ?? (await handleAdmin(req, pd)) ?? (await handleSocial(req, pd)) ?? (await handleBuilder(req, bd))
        ?? (d.iconsDir ? await handleIcons(req, { cfg: pd.cfg, store: d.store, dir: d.iconsDir, now }) : null);
      if (res) return res;
    }
    const isWellKnown = path === "/.well-known/agent-market.json";
    if (!isWellKnown && !path.startsWith("/v1/")) return notFound("Unknown route");
    if (!READ.has(req.method)) return apiError(405, "method_not_allowed", "Method not allowed", undefined, { Allow: "GET, HEAD" });
    if (isWellKnown) return wellKnownApi(req, d.info, d.signer);

    const seg = path.slice(4).split("/").filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return "\0"; } });
    if (seg.includes("\0")) return badParam("path", "Malformed percent-encoding");
    if (seg[0] === "index" && seg.length === 1) return indexApi(req, d.db, d.signer);
    if (seg[0] === "agents") {
      if (seg.length === 1) return listAgentsApi(req, d.db);
      const [, author, slug, kind, version, file] = seg as [string, string, string, string?, string?, string?];
      if (seg.length === 4 && isFeedbackKind(kind)) return feedbackApi(req, d.db, author, slug, kind);
      if (seg.length === 3) return agentDetailApi(req, d.db, author, slug);
      if (kind === "versions" && version) {
        if (seg.length === 5) return manifestApi(req, d.db, author, slug, version);
        if (seg.length === 6 && file === "file") return fileApi(req, d.db, d.store, now(), author, slug, version);
      }
    }
    if (seg[0] === "authors" && seg.length === 2) return authorApi(req, d.db, seg[1]!);
    return notFound("Unknown route");
  }

  return {
    async handle(req: Request, ip: string): Promise<Response> {
      try {
        return await route(req, ip);
      } catch (e) {
        if (e instanceof CursorError) return badParam("cursor", "Invalid cursor");
        console.error(`api: ${req.method} ${new URL(req.url).pathname} failed:`, (e as Error).message);
        return apiError(500, "internal", "Internal error");
      }
    },
  };
}

export type App = ReturnType<typeof createApp>;

/** Bun.serve fetch adapter: passes the peer address (raw IPs are only hashed downstream, never stored). */
export const fetchHandler = (app: App) => (req: Request, server: { requestIP(r: Request): { address: string } | null }): Promise<Response> =>
  app.handle(req, server.requestIP(req)?.address ?? "unknown");
