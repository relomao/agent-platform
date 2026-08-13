import { Outlet } from "react-router-dom";

// 全局侧边栏（AppShell）已包含「设置」分组下的所有子项，
// 这里仅作为设置区路由的占位容器，直接渲染子路由。
// main 自身不再滚动，这里用 h-full + overflow-y-auto 让设置内容在固定区域内自行滚动。
export function SettingsLayout() {
  return (
    <div className="h-full overflow-y-auto">
      <Outlet />
    </div>
  );
}
