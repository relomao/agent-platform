export function Placeholder({ title }: { title: string }) {
  return (
    <div>
      <h1 className="text-xl font-semibold tracking-tight mb-2">{title}</h1>
      <div className="rounded-xl border border-dashed border-line bg-card/50 p-10 text-center text-muted text-sm">
        该模块在 MVP 之后规划实现（参考 PROJECT_.md 模块 17）。
      </div>
    </div>
  );
}
