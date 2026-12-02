import { useAsync } from "./use.async.ts";
import { getMe, type Me } from "./account.client.ts";

/** Who is signed in (null = nobody); one cheap GET per mount. */
export const useMe = () => useAsync<Me | null>(() => getMe(), "me");
