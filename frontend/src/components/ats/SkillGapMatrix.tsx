"use client";

import React from "react";
import { CheckCircle2, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import type { AtsFormattingCheck } from "@/lib/types";

export function SkillGapMatrix({
  matched,
  partial,
  missing,
  formattingChecks,
  showSkills = true,
}: {
  matched: string[];
  partial: string[];
  missing: string[];
  formattingChecks: AtsFormattingCheck[];
  /**
   * Hide the matched/partial/missing columns when skills were not compared
   * against a job description (candidate resume-health-only analysis);
   * formatting checks still render.
   */
  showSkills?: boolean;
}) {
  return (
    <div className="space-y-4">
      {showSkills && (
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <div className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-3.5">
          <h3 className="text-[13px] font-semibold text-[#111827] mb-2">
            Matched Skills ({matched.length})
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {matched.length > 0 ? (
              matched.map((skill) => (
                <Badge key={skill} tone="success">
                  {skill}
                </Badge>
              ))
            ) : (
              <span className="text-[12px] text-[#9CA3AF]">None matched</span>
            )}
          </div>
        </div>

        <div className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-3.5">
          <h3 className="text-[13px] font-semibold text-[#111827] mb-2">
            Partial / Adjacent ({partial.length})
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {partial.length > 0 ? (
              partial.map((skill) => (
                <Badge key={skill} tone="warning">
                  {skill}
                </Badge>
              ))
            ) : (
              <span className="text-[12px] text-[#9CA3AF]">None detected</span>
            )}
          </div>
        </div>

        <div className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-3.5">
          <h3 className="text-[13px] font-semibold text-[#111827] mb-2">
            Missing Skills ({missing.length})
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {missing.length > 0 ? (
              missing.map((skill) => (
                <Badge key={skill} tone="danger">
                  {skill}
                </Badge>
              ))
            ) : (
              <span className="text-[12px] text-[#059669]">Zero skill gaps</span>
            )}
          </div>
        </div>
      </div>
      )}

      {formattingChecks.length > 0 && (
        <div className="rounded-[8px] border border-[#E5E7EB] bg-[#F9FAFB] p-4">
          <h3 className="text-[13px] font-semibold text-[#111827] mb-2.5">
            ATS Formatting & Parsability Checks
          </h3>
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {formattingChecks.map((item) => (
              <li
                key={item.check}
                className="flex items-start gap-2 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] p-2.5 text-[12px]"
              >
                {item.passed ? (
                  <CheckCircle2
                    className="mt-0.5 h-4 w-4 shrink-0 text-[#059669]"
                    aria-hidden="true"
                  />
                ) : (
                  <XCircle
                    className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]"
                    aria-hidden="true"
                  />
                )}
                <div>
                  <div className="font-medium text-[#111827]">{item.check}</div>
                  <div className="text-[#4B5563]">{item.detail}</div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
