import type { Database } from "bun:sqlite";
import { isAuthPath } from "../auth/google.oidc.ts";
import { handleAuth, type AuthDeps } from "../auth/auth.routes.ts";
import { handleAvatar } from "../auth/avatar.store.ts";
import type { AuthStore } from "../auth/auth.store.ts";
import type { Signer } from "../signing/key.store.ts";
import { writeLimits, type WriteLimits } from "../auth/write.limit.ts";
import type { RateLimiter } from "../auth/rate.limit.ts";
import { handleAssistant } from "../builder/assistant.api.ts";
import { handleBuilder } from "../builder/builder.api.ts";
import type { BuilderConfig } from "../builder/builder.limits.ts";
import type { FetchLike } from "../builder/builder.service.ts";
import { handleIcons } from "../icons/icons.api.ts";
import { CursorError } from "../db/index.ts";
import { handleAdmin } from "../publish/admin.api.ts";
import { handleLifecycle } from "../publish/lifecycle.api.ts";
import { handleMyAgents } from "../publish/my.agents.api.ts";
import { agentPacksApi, packsApi } from "../packs/packs.api.ts";
import { handleMyPacks, handlePacks } from "../packs/packs.write.api.ts";
import { handlePublish } from "../publish/publish.api.ts";
import { authorApi, feedbackApi, isFeedbackKind } from "../social/feedback.read.api.ts";
import { handleSocial } from "../social/feedback.write.api.ts";
import { agentDetailApi, listAgentsApi } from "./agents.api.ts";
import { apiError, badParam, CACHE, jsonEtag, notFound } from "./api.errors.ts";
import { indexApi } from "./index.api.ts";
import { handleMe, handleMyHires, sessionApi } from "./me.api.ts";
import { authenticate } from "../auth/auth.guard.ts";
import { isAdmin, isSuperAdmin } from "../auth/roles.ts";
import { listCategories } from "../admin/categories.api.ts";
import { listFeatured } from "../admin/featured.api.ts";
import { flagOn } from "../dev/flags.api.ts";
import { captureConsole, recordRequestError } from "../dev/logs.buffer.ts";
import { handleStaffApi } from "./staff.api.ts";
import { statusApi } from "./status.api.ts";
import { bundleFileApi, fileApi, manifestApi } from "./versions.api.ts";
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
  /** Per-user chat limiter for POST /v1/builder/chat. */
  assistantLimiter?: RateLimiter;
  /** Where sanitised PNG icons live (<data dir>/icons); omitted = icon routes are off. */
  iconsDir?: string;
  /** Process env: env-pinned flags and the settings source shown in /dev › System. Defaults to none. */
  env?: Record<string, string | undefined>;
  /** Called after /dev › Flags changes a setting so the server rebuilds auth from it. */
  onSettingsChange?: () => void;
}

const READ = new Set(["GET", "HEAD"]);

/** The whole HTTP surface except the web UI. `ip` comes from server.requestIP (behind Caddy: forwarded header). */
export function createApp(d: AppDeps) {
  const [now, limits, env] = [d.now ?? Date.now, d.limits ?? writeLimits(), d.env ?? {}];
  captureConsole();

  /** MAINTENANCE: every API write except a super_admin's answers 503 (sign-in under /auth keeps working). */
  const maintenanceBlocks = (req: Request): boolean =>
    flagOn(d.db, env, "MAINTENANCE") && !isSuperAdmin(authenticate(req, d.store, now())?.user);

  async function route(req: Request, ip: string): Promise<Response> {
    const path = new URL(req.url).pathname;
    if (path.startsWith("/assets/avatars/") && d.auth?.avatarsDir) return (await handleAvatar(req, d.auth.avatarsDir)) ?? notFound("Unknown route");
    if (path.startsWith("/assets/icons/") && d.iconsDir) {
      // Serving needs no sign-in, so it must work when OAuth is not configured.
      const cfg = d.auth?.cfg ?? { origin: d.info.url, githubClientId: "", githubClientSecret: "", sessionTtlMs: 0 };
      return (await handleIcons(req, { cfg, store: d.store, dir: d.iconsDir, now })) ?? notFound("Unknown route");
    }
    if (!READ.has(req.method) && path.startsWith("/v1/") && maintenanceBlocks(req)) {
      return apiError(503, "maintenance", "The market is in maintenance mode; changes are paused. Try again later.", undefined, { "Retry-After": "300" });
    }
    if (path === "/v1/session" && READ.has(req.method)) return sessionApi(req, d.auth);
    if (isAuthPath(path) || path === "/v1/me" || path.startsWith("/v1/me/")) {
      if (!d.auth) return apiError(503, "auth_disabled", "Sign-in is not configured on this market");
      return (isAuthPath(path) ? await handleAuth(req, ip, d.auth) : (await handleMe(req, d.auth)) ?? handleMyHires(req, { db: d.db, cfg: d.auth.cfg, store: d.store, now }) ?? handleMyAgents(req, { db: d.db, cfg: d.auth.cfg, store: d.store, now }) ?? handleMyPacks(req, { db: d.db, cfg: d.auth.cfg, store: d.store, now })) ?? notFound("Unknown route");
    }
    if (path.startsWith("/v1/") && (!READ.has(req.method) || path.startsWith("/v1/admin/") || path.startsWith("/v1/dev/"))) {
      if (!d.auth) return apiError(503, "auth_disabled", "Sign-in is not configured on this market");
      const pd = { db: d.db, signer: d.signer, cfg: d.auth.cfg, store: d.store, now, limits };
      const bd = { db: d.db, cfg: pd.cfg, store: d.store, builder: d.builder ?? null, fetch: d.builderFetch ?? ((u: string, i: RequestInit) => fetch(u, i)), limiter: d.builderLimiter, assistantLimiter: d.assistantLimiter, now };
      const staff = await handleStaffApi(req, { db: d.db, cfg: pd.cfg, store: d.store, now, signer: d.signer, env, onChange: d.onSettingsChange });
      if (staff) return staff;
      const res = (await handlePublish(req, pd)) ?? (await handlePacks(req, pd)) ?? (await handleLifecycle(req, pd)) ?? (await handleAdmin(req, pd)) ?? (await handleSocial(req, pd)) ?? (await handleBuilder(req, bd)) ?? (await handleAssistant(req, bd))
        ?? (d.iconsDir ? await handleIcons(req, { cfg: pd.cfg, store: d.store, dir: d.iconsDir, now }) : null);
      if (res) return res;
    }
    const isWellKnown = path === "/.well-known/agent-market.json";
    if (!isWellKnown && !path.startsWith("/v1/")) return notFound("Unknown route");
    if (!READ.has(req.method)) return apiError(405, "method_not_allowed", "Method not allowed", undefined, { Allow: "GET, HEAD" });
    if (isWellKnown) return wellKnownApi(req, d.info, d.signer);

    const seg = path.slice(4).split("/").filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return "\0"; } });
    if (seg.includes("\0")) return badParam("path", "Malformed percent-encoding");
    if (seg[0] === "status" && seg.length === 1) return statusApi(d.db, env);
    if (seg[0] === "index" && seg.length === 1) return indexApi(req, d.db, d.signer);
    if (seg[0] === "agents") {
      if (seg.length === 1) return listAgentsApi(req, d.db);
      const [, author, slug, kind, version, file] = seg as [string, string, string, string?, string?, string?];
      if (seg.length === 4 && isFeedbackKind(kind)) return feedbackApi(req, d.db, author, slug, kind);
      if (seg.length === 4 && kind === "packs") return agentPacksApi(req, d.db, author, slug);
      if (seg.length === 3) {
        const who = authenticate(req, d.store, now())?.user;
        return agentDetailApi(req, d.db, author, slug, (a) => !!who && (who.id === a.authorId || isAdmin(who)));
      }
      if (kind === "versions" && version) {
        if (seg.length === 5) return manifestApi(req, d.db, author, slug, version);
        if (seg.length === 6 && file === "file") return fileApi(req, d.db, d.store, now(), author, slug, version);
        if (seg.length >= 7 && file === "files") return bundleFileApi(req, d.db, author, slug, version, seg.slice(6).join("/"));
      }
    }
    if (seg[0] === "packs") {
      const who = authenticate(req, d.store, now())?.user;
      return packsApi(req, d.db, seg, (p) => (who && isAdmin(who) ? "admin" : who && who.id === p.authorId ? "owner" : null));
    }
    if (seg[0] === "categories" && seg.length === 1) return jsonEtag(req, { items: listCategories(d.db) }, CACHE.list);
    if (seg[0] === "featured" && seg.length === 1) return jsonEtag(req, { items: listFeatured(d.db) }, CACHE.list);
    if (seg[0] === "authors" && seg.length === 2) return authorApi(req, d.db, seg[1]!);
    return notFound("Unknown route");
  }

  /** Caller id for the error log; a failing store must not replace the original error. */
  const userIdOf = (req: Request): number | null => {
    try {
      return authenticate(req, d.store, now())?.user.id ?? null;
    } catch (e) {
      console.warn(`api: could not identify the caller for the error log: ${(e as Error).message}`);
      return null;
    }
  };

  /**
   * Signed-in callers (cookie or bearer) never get a cached copy: owners/admins must see their own change at once.
   * Anonymous public reads keep the short public cache + ETag; `Vary` keeps shared caches from mixing the two.
   */
  const privateIfSignedIn = (req: Request, res: Response): Response => {
    if (!new URL(req.url).pathname.startsWith("/v1/")) return res;
    const hasCreds = req.headers.has("cookie") || req.headers.has("authorization");
    if (!hasCreds && !res.headers.get("cache-control")?.startsWith("public")) return res;
    if (hasCreds && authenticate(req, d.store, now())) res.headers.set("Cache-Control", "private, no-store");
    res.headers.append("Vary", "Cookie, Authorization");
    return res;
  };

  return {
    async handle(req: Request, ip: string): Promise<Response> {
      const path = new URL(req.url).pathname;
      try {
        const res = privateIfSignedIn(req, await route(req, ip));
        // 503 is an expected state (maintenance, sign-in or builder off), not a failure worth a log line
        if (res.status >= 500 && res.status !== 503) recordRequestError(req.method, path, res.status, userIdOf(req), "");
        return res;
      } catch (e) {
        if (e instanceof CursorError) return badParam("cursor", "Invalid cursor");
        console.error(`api: ${req.method} ${path} failed:`, (e as Error).message);
        recordRequestError(req.method, path, 500, userIdOf(req), (e as Error).message);
        return apiError(500, "internal", "Internal error");
      }
    },
  };
}

export type App = ReturnType<typeof createApp>;

/** Bun.serve fetch adapter: passes the peer address (raw IPs are only hashed downstream, never stored). */
export const fetchHandler = (app: App) => (req: Request, server: { requestIP(r: Request): { address: string } | null }): Promise<Response> =>
  app.handle(req, server.requestIP(req)?.address ?? "unknown");
