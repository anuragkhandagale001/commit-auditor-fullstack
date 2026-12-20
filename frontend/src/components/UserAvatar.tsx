import { useEffect, useState } from "react";
import { User } from "lucide-react";

interface Props {
  src?: string | null;
  name?: string | null;
  login?: string | null;
  size?: "sm" | "md" | "lg";
}

export function UserAvatar({ src, name, login, size = "md" }: Props) {
  const [error, setError] = useState(false);

  useEffect(() => {
    setError(false);
  }, [src]);

  const sizeClasses = {
    sm: "h-8 w-8 text-xs",
    md: "h-12 w-12 text-base",
    lg: "h-16 w-16 text-xl",
  };

  const label = name || login || "";
  const initials = label
    .trim()
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const fallbackSrc = login ? `https://github.com/${login}.png` : null;
  const imageSrc = src || fallbackSrc;

  if (!imageSrc || error) {
    return (
      <div
        className={`rounded-full bg-[#0d1117] border border-[#30363d] flex items-center justify-center font-bold text-[#8b949e] shrink-0 ${sizeClasses[size]}`}
        aria-label={label || "User avatar"}
      >
        {initials ? initials : <User className="h-1/2 w-1/2" />}
      </div>
    );
  }

  return (
    <img
      src={imageSrc}
      alt={label || "Avatar"}
      onError={() => setError(true)}
      className={`rounded-full border border-[#30363d] object-cover bg-[#0d1117] shrink-0 ${sizeClasses[size]}`}
    />
  );
}