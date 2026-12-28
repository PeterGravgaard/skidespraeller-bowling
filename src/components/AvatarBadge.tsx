import { AVATAR_META, type AvatarId } from "../../shared/types";

interface Props {
  avatar: AvatarId;
  size: number;
  active?: boolean;
  color?: string;
}

export function AvatarBadge({ avatar, size, active, color }: Props) {
  const meta = AVATAR_META[avatar] ?? AVATAR_META.bo;
  const borderColor = active ? color || meta.color : "#ffb627";

  return (
    <div
      className="avatar-circle"
      style={{
        width: size,
        height: size,
        border: `${size >= 50 ? 3 : 2.5}px solid ${borderColor}`,
        boxShadow: active ? `0 0 12px ${borderColor}` : "0 2px 0 rgba(0,0,0,0.3)",
        fontSize: Math.round(size * 0.56),
      }}
    >
      {meta.image ? (
        <img src={meta.image} alt={meta.label} />
      ) : (
        <span aria-hidden="true">{meta.emoji || "🎳"}</span>
      )}
    </div>
  );
}
