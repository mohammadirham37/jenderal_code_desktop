/** Projects whose editor wanted code intelligence (or formatting with the
 *  project's own setup) while the project was not trusted: the editor shows
 *  a notice offering "Trust project". "Not now" hides it until the app
 *  restarts. Trust itself lives in `AppSettings.lsp_trusted_projects`. */
import { create } from "zustand";
import { api } from "@/lib/ipc";
import { useApp } from "./app";

interface LspTrustState {
  /** Workspace ids whose editor hit an untrusted project. */
  needed: Record<string, true>;
  dismissed: Record<string, true>;
  need: (workspaceId: string) => void;
  dismiss: (workspaceId: string) => void;
  trust: (workspaceId: string) => Promise<void>;
}

export const useLspTrust = create<LspTrustState>((set, get) => ({
  needed: {},
  dismissed: {},
  need: (workspaceId) => {
    if (!get().needed[workspaceId]) set((s) => ({ needed: { ...s.needed, [workspaceId]: true } }));
  },
  dismiss: (workspaceId) => set((s) => ({ dismissed: { ...s.dismissed, [workspaceId]: true } })),
  trust: async (workspaceId) => {
    const settings = await api.lspTrustProject(workspaceId);
    // The editor restarts its language features when this list changes.
    useApp.setState({ settings });
    set((s) => {
      const needed = { ...s.needed };
      delete needed[workspaceId];
      return { needed };
    });
  },
}));
