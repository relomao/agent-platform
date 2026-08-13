import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { LogOut, Menu } from "lucide-react";
import { auth } from "../../lib/auth";
import { useStore } from "../../store";

function getInitial(name?: string, email?: string) {
  const s = (name || email || "?").trim();
  return s ? s[0].toUpperCase() : "?";
}

export function Header({ onMenu }: { onMenu: () => void }) {
  const nav = useNavigate();
  const user = useStore((s) => s.user);
  const setUser = useStore((s) => s.setUser);
  const setWorkspaceId = useStore((s) => s.setWorkspaceId);
  const [open, setOpen] = useState(false);

  function logout() {
    auth.clear();
    setUser(null);
    setWorkspaceId("");
    nav("/login");
  }

  const displayName = user?.name || user?.email || "未登录";

  return (
    <header className="h-14 shrink-0 border-b border-line bg-panel/80 backdrop-blur flex items-center justify-between px-4 lg:px-6">
      <button
        type="button"
        onClick={onMenu}
        className="lg:hidden grid place-items-center w-9 h-9 rounded-lg text-muted hover:bg-card hover:text-zinc-200"
        aria-label="打开菜单"
      >
        <Menu className="w-5 h-5" />
      </button>

      <div className="ml-auto relative">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex items-center gap-2.5 px-2 py-1.5 rounded-lg hover:bg-card transition"
        >
          <div className="w-8 h-8 rounded-full bg-gradient-to-br from-indigo-500 to-violet-600 grid place-items-center text-white text-xs font-semibold shrink-0">
            {getInitial(user?.name, user?.email)}
          </div>
          <div className="hidden sm:block text-left leading-tight">
            <div className="text-sm text-zinc-100">{displayName}</div>
            {user?.email && <div className="text-xs text-muted">{user.email}</div>}
          </div>
        </button>

        {open && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
            <div className="absolute right-0 mt-2 w-60 rounded-xl border border-line bg-card p-1.5 shadow-2xl z-50">
              <div className="px-3 py-2.5 border-b border-line">
                <div className="text-sm text-zinc-100 truncate">{user?.name || "—"}</div>
                <div className="text-xs text-muted truncate">{user?.email}</div>
              </div>
              <button
                type="button"
                onClick={logout}
                className="w-full flex items-center gap-2 px-3 py-2 mt-1 rounded-lg text-sm text-red-400 hover:bg-panel transition"
              >
                <LogOut className="w-4 h-4" /> 退出登录
              </button>
            </div>
          </>
        )}
      </div>
    </header>
  );
}
