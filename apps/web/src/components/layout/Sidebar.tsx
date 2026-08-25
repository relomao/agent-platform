import { NavLink } from "react-router-dom";
import {
  MessageSquare,
  History,
  KeyRound,
  User,
  Users,
  Wallet,
  GitBranch,
  Bell,
  Boxes,
  Workflow,
  Plug,
} from "lucide-react";

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const PRIMARY: NavItem[] = [
  { to: "/chat", label: "对话", icon: MessageSquare },
  { to: "/runs", label: "运行历史", icon: History },
];

const SETTINGS: NavItem[] = [
  { to: "/settings/provider", label: "模型 Provider", icon: KeyRound },
  { to: "/settings/agents", label: "Agent 编排", icon: Workflow },
  { to: "/settings/profile", label: "个人信息", icon: User },
  { to: "/settings/workspace", label: "工作空间", icon: Users },
  { to: "/settings/billing", label: "成本限额", icon: Wallet },
  { to: "/settings/approval", label: "审批策略", icon: GitBranch },
  { to: "/settings/notify", label: "通知设置", icon: Bell },
  { to: "/settings/mcp", label: "MCP 服务器", icon: Plug },
];

function Item({ item, onNavigate }: { item: NavItem; onNavigate?: () => void }) {
  const Icon = item.icon;
  return (
    <NavLink
      to={item.to}
      onClick={onNavigate}
      className={({ isActive }) =>
        `flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition ${
          isActive
            ? "bg-card text-white border border-line"
            : "text-muted hover:bg-card hover:text-zinc-200"
        }`
      }
    >
      <Icon className="w-4 h-4 shrink-0" />
      <span className="truncate">{item.label}</span>
    </NavLink>
  );
}

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <div className="flex flex-col h-full w-full">
      <div className="flex items-center gap-2.5 px-3 h-14 border-b border-line shrink-0">
        <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-500 to-violet-600 grid place-items-center shrink-0">
          <Boxes className="w-4 h-4 text-white" />
        </div>
        <span className="text-sm font-semibold tracking-tight text-zinc-100 truncate">
          Agent Orchestrator
        </span>
      </div>
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {PRIMARY.map((it) => (
          <Item key={it.to} item={it} onNavigate={onNavigate} />
        ))}
        <div className="pt-4 pb-1 px-3 text-[11px] font-medium uppercase tracking-wider text-muted">
          设置
        </div>
        {SETTINGS.map((it) => (
          <Item key={it.to} item={it} onNavigate={onNavigate} />
        ))}
      </nav>
      <div className="px-4 py-3 border-t border-line text-[11px] text-muted shrink-0">
        企业级多 Agent 编排平台
      </div>
    </div>
  );
}
