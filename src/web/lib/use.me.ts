import { useAsync } from "./use.async.ts";
import { getMe, type Me } from "./account.client.ts";

/** /setup renders outside the site shell and asks for the signed-in user itself (setup.page.tsx), so the shell skips /v1/me there. */
export const loadMe = (path: string): Promise<Me | null> => (path === "/setup" ? Promise.resolve(null) : getMe());

/** Who is signed in (null = nobody); one cheap GET per mount. */
export const useMe = () => useAsync<Me | null>(() => loadMe(location.pathname), "me");
