import React from "react";

export function KpiCard({
  label,
  value,
  hint,
  icon,
}: {
  label: string;
  value: string | number;
  hint?: string;
  icon?: React.ReactNode;
}) {
  return (
    <div className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-5 transition-colors hover:border-[#D1D5DB]">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] leading-[18px] font-medium text-[#4B5563]">
          {label}
        </span>
        {icon && <span className="text-[#9CA3AF]">{icon}</span>}
      </div>
      <div className="mt-2 font-mono text-[28px] leading-[34px] font-semibold tracking-[-0.02em] text-[#111827]">
        {value}
      </div>
      {hint && (
        <p className="mt-1.5 text-[12px] leading-[16px] text-[#9CA3AF]">
          {hint}
        </p>
      )}
    </div>
  );
}
