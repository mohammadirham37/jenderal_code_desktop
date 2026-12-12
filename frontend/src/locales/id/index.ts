/** Indonesian UI strings, keyed by the English text (see `lib/i18n.ts`).
 *  One file per area; later files win on duplicate keys. */
import common from "./common";
import app from "./app";
import chat from "./chat";
import pages from "./pages";
import settings from "./settings";
import workspace from "./workspace";

export const ID: Record<string, string> = {
  ...common,
  ...app,
  ...workspace,
  ...pages,
  ...settings,
  ...chat,
};
