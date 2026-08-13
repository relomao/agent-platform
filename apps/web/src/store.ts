import { create } from "zustand";

export interface CurrentUser {
  id: string;
  email: string;
  name?: string;
}

interface AppState {
  user: CurrentUser | null;
  workspaceId: string | null;
  setUser: (u: CurrentUser | null) => void;
  setWorkspaceId: (id: string) => void;
}

const WS_KEY = "agent_platform_ws";

export const useStore = create<AppState>((set) => ({
  user: null,
  workspaceId: localStorage.getItem(WS_KEY) || null,
  setUser: (u) => set({ user: u }),
  setWorkspaceId: (id) => {
    localStorage.setItem(WS_KEY, id);
    set({ workspaceId: id });
  },
}));
