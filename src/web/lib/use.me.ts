import { useAsync } from "./use.async.ts";
import { getMe, type Me } from "./account.client.ts";

/** Nobody can be signed in while /setup runs (sign-in is not configured, so /v1/me would only log a 503); the wizard reloads the page when done. */
export const loadMe = (path: string): Promise<Me | null> => (path === "/setup" ? Promise.resolve(null) : getMe());

/** Who is signed in (null = nobody); one cheap GET per mount. */
export const useMe = () => useAsync<Me | null>(() => loadMe(location.pathname), "me");
