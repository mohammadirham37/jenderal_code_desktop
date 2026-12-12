/** JenderalCode Cloud AI account as last fetched (requests left, passes, email),
 *  shared by the chat chip, Provider Center and Settings. */
import { create } from "zustand";
import { api, type CloudAccount } from "@/lib/ipc";

interface CloudState {
  account: CloudAccount | null;
  loaded: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  set: (account: CloudAccount | null) => void;
}

let inflight: Promise<void> | null = null;

export const useCloud = create<CloudState>((set) => ({
  account: null,
  loaded: false,
  error: null,
  refresh: () => {
    inflight ??= api
      .cloudAccount()
      .then((account) => set({ account, loaded: true, error: null }))
      .catch((e) => {
        if (String(e).startsWith("unauthorized")) set({ account: null, loaded: true, error: null });
        else set({ loaded: true, error: String(e) });
      })
      .finally(() => {
        inflight = null;
      });
    return inflight;
  },
  set: (account) => set({ account, loaded: true, error: null }),
}));
