/** Default agent icon: a robot head (same style as claude-manager's avatars) tinted with the curated colour. */
export function RobotAvatar({ color, size }: { color: string; size: number }) {
  const ink = { stroke: "var(--bot-ink)", strokeWidth: 2.5 } as const;
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden className="shrink-0">
      <path d="M32 14V8" stroke="var(--bot-ink)" strokeWidth={2.5} strokeLinecap="round" />
      <circle cx={32} cy={7} r={3.4} fill="var(--bot-acc)" {...ink} />
      <rect x={19} y={53} width={26} height={11} rx={5} fill={color} {...ink} />
      <circle cx={10} cy={35} r={3.8} fill="var(--bot-acc)" {...ink} />
      <circle cx={54} cy={35} r={3.8} fill="var(--bot-acc)" {...ink} />
      <rect x={10} y={16} width={44} height={38} rx={12} fill={color} {...ink} />
      <rect x={16} y={24} width={32} height={20} rx={7} fill="var(--bot-screen)" />
      <rect x={23} y={30} width={5} height={8} rx={2.5} fill="var(--bot-eye)" />
      <rect x={36} y={30} width={5} height={8} rx={2.5} fill="var(--bot-eye)" />
    </svg>
  );
}
