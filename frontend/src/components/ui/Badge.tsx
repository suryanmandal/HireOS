import React from "react";

export type BadgeTone = "success" | "warning" | "danger" | "interactive" | "neutral";

const TONE_CLASSES: Record<BadgeTone, string> = {
  success: "bg-[#ECFDF5] text-[#059669] border-[#A7F3D0]",
  warning: "bg-[#FFFBEB] text-[#D97706] border-[#FDE68A]",
  danger: "bg-[#FEF2F2] text-[#DC2626] border-[#FECACA]",
  interactive: "bg-[#EFF6FF] text-[#2563EB] border-[#BFDBFE]",
  neutral: "bg-[#F9FAFB] text-[#4B5563] border-[#E5E7EB]",
};

export function Badge({
  children,
  tone = "neutral",
  mono = false,
  className = "",
}: {
  children: React.ReactNode;
  tone?: BadgeTone;
  mono?: boolean;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[12px] leading-[16px] font-medium tracking-[0.01em] ${
        mono ? "font-mono" : ""
      } ${TONE_CLASSES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}
