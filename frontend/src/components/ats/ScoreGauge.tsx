"use client";

import React from "react";
import { Badge } from "@/components/ui/Badge";

export function ScoreGauge({
  score,
  status,
}: {
  score: number;
  status: string;
}) {
  const clamped = Math.max(0, Math.min(100, score));
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (clamped / 100) * circumference;

  const strokeColor =
    clamped >= 75 ? "#059669" : clamped >= 55 ? "#D97706" : "#DC2626";
  const badgeTone =
    clamped >= 75 ? "success" : clamped >= 55 ? "warning" : "danger";

  return (
    <div className="flex items-center gap-5">
      <div className="relative h-28 w-28 shrink-0">
        <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90" aria-hidden="true">
          <circle
            cx="50"
            cy="50"
            r={radius}
            fill="none"
            stroke="#E5E7EB"
            strokeWidth="8"
          />
          <circle
            cx="50"
            cy="50"
            r={radius}
            fill="none"
            stroke={strokeColor}
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={strokeDashoffset}
            className="transition-all duration-500"
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="font-mono text-[28px] leading-[34px] font-semibold tracking-[-0.02em] text-[#111827]">
            {clamped}
          </span>
          <span className="font-mono text-[11px] text-[#9CA3AF]">/ 100</span>
        </div>
      </div>

      <div>
        <div className="text-[12px] font-medium text-[#4B5563]">
          ATS Alignment Score
        </div>
        <div className="mt-1.5 flex items-center gap-2">
          <Badge tone={badgeTone}>{status}</Badge>
          {clamped >= 75 && (
            <Badge tone="success">Auto-Shortlist Eligible</Badge>
          )}
        </div>
        <p className="mt-2 text-[12px] leading-[18px] text-[#4B5563]">
          Evaluated on normalized skills, experience tenure, and measurable impact.
        </p>
      </div>
    </div>
  );
}
