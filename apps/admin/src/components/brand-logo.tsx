import Image from "next/image";
import { cn } from "@/lib/utils";

/**
 * The Daljir One lockup: the D mark on its navy tile, and the wordmark
 * "Daljir One" (Daljir in white or ink, One in the logo's sky blue).
 * Use it wherever the product is named. See docs/brand/brand-guidelines.md.
 */
export function BrandLogo({
  tone = "onLight",
  size = "md",
  tagline,
  className,
}: {
  /** onLight for light backgrounds, onDark for navy ones. */
  tone?: "onLight" | "onDark";
  size?: "sm" | "md" | "lg";
  /** Optional line under the wordmark, e.g. the slogan. */
  tagline?: string;
  className?: string;
}) {
  const mark = { sm: 32, md: 40, lg: 56 }[size];
  const word = { sm: "text-lg", md: "text-xl", lg: "text-3xl" }[size];
  return (
    <span className={cn("inline-flex items-center gap-3", className)}>
      <Image
        src="/brand/daljir-one-mark.png"
        alt=""
        aria-hidden="true"
        width={mark}
        height={mark}
        priority
        className={cn("shrink-0 rounded-[22%] shadow-sm", tone === "onDark" && "ring-1 ring-paper/15")}
      />
      <span className="flex flex-col leading-none">
        <span className={cn("font-display font-bold tracking-tight", word)}>
          <span className={tone === "onDark" ? "text-paper" : "text-ink"}>Daljir</span>{" "}
          <span className="text-accent">One</span>
        </span>
        {tagline ? (
          <span
            className={cn(
              "mt-1.5 text-[11px] font-medium tracking-[0.04em]",
              tone === "onDark" ? "text-paper/70" : "text-muted",
            )}
          >
            {tagline}
          </span>
        ) : null}
      </span>
    </span>
  );
}
