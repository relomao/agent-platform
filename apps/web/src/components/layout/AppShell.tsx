import { useEffect, useState } from "react";
import { Outlet } from "react-router-dom";
import { Sidebar } from "./Sidebar";
import { Header } from "./Header";
import { api } from "../../lib/api";
import { useStore } from "../../store";
import { auth } from "../../lib/auth";

export function AppShell() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const user = useStore((s) => s.user);
  const setUser = useStore((s) => s.setUser);

  // 已登录但 store 中还没有用户信息时，拉取一次当前用户
  useEffect(() => {
    if (auth.isAuthed() && !user) {
      api
        .me()
        .then(setUser)
        .catch(() => {});
    }
  }, [user, setUser]);

  return (
    <div className="h-screen flex bg-bg text-zinc-200">
      {/* 桌面端固定侧边栏 */}
      <aside className="hidden lg:flex w-60 shrink-0 border-r border-line bg-panel">
        <Sidebar />
      </aside>

      {/* 移动端抽屉 */}
      {mobileOpen && (
        <>
          <div
            className="fixed inset-0 z-30 bg-black/50 lg:hidden"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="fixed inset-y-0 left-0 z-40 w-64 border-r border-line bg-panel lg:hidden">
            <Sidebar onNavigate={() => setMobileOpen(false)} />
          </aside>
        </>
      )}

      {/* 右侧主区：Header + 自适应内容。main 自身不再滚动，由各页面内部自行滚动，
          从而保证对话工作台的「头部/输入栏固定、仅中间消息区滚动」布局。 */}
      <div className="flex flex-col flex-1 min-w-0">
        <Header onMenu={() => setMobileOpen(true)} />
        <main className="flex-1 min-w-0 overflow-hidden">
          <div className="w-full px-4 sm:px-6 lg:px-8 pt-8 pb-6 h-full">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
