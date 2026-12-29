/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 */

import { cn } from "@/lib/utils";

interface LogoProps {
  size?: "sm" | "md" | "lg";
  /** Show the full wordmark (true) or just the V icon mark (false). */
  showText?: boolean;
  className?: string;
}

/**
 * Crypto Vision brand logo.
 *
 * Full mode: serif wordmark "cryptoVision" with oversized V.
 * Icon mode (showText=false): the "V" mark on a dark-blue rounded square.
 *
 * Used in Header, Footer, and anywhere the brand mark is needed.
 */
export default function Logo({ size = "md", showText = true, className }: LogoProps) {
  const cfg = {
    sm: { icon: 24, crypto: "text-sm", v: "text-xl", ision: "text-sm" },
    md: { icon: 28, crypto: "text-base", v: "text-2xl", ision: "text-base" },
    lg: { icon: 36, crypto: "text-xl", v: "text-3xl", ision: "text-xl" },
  }[size];

  if (!showText) {
    /* Icon‑only — the stylized "V" on dark-blue rounded square */
    return (
      <span className={cn("inline-flex items-center", className)}>
        <svg
          width={cfg.icon}
          height={cfg.icon}
          viewBox="0 0 512 512"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-label="Crypto Vision"
          className="shrink-0"
        >
          <rect width="512" height="512" rx="96" fill="var(--color-accent, #1e3a5f)" />
          {/* The same outline as scripts/brand-paths.mjs */}
          <path
            transform="translate(86 87) scale(0.68)"
            d="M0 0H195V14C160 18 144 33 144 52C144 64 148 80 155 99L282 419L410 99C416 83 420 66 420 52C420 32 398 18 350 14V0H500V14C468 19 450 38 435 72L266 505C264 510 261 511 259 511H258C255 511 253 510 251 505L78 72C64 38 46 19 0 14Z"
            fill="#ffffff"
          />
        </svg>
      </span>
    );
  }

  /* Full wordmark — "cryptoVision" with oversized V */
  return (
    <span
      className={cn("inline-flex items-baseline", className)}
      aria-label="Crypto Vision News"
    >
      <span
        className={cn(cfg.crypto, "font-normal tracking-wide")}
        style={{ fontFamily: "Georgia, 'Times New Roman', serif", color: "var(--color-text-primary)" }}
      >
        crypto
      </span>
      <span
        className={cn(cfg.v, "font-bold")}
        style={{ fontFamily: "Georgia, 'Times New Roman', serif", color: "var(--color-text-primary)" }}
      >
        V
      </span>
      <span
        className={cn(cfg.ision, "font-normal tracking-wide")}
        style={{ fontFamily: "Georgia, 'Times New Roman', serif", color: "var(--color-text-primary)" }}
      >
        ision
      </span>
    </span>
  );
}
