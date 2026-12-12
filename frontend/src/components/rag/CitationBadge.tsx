"use client";

import React, { useState } from "react";
import { ChevronDown, ChevronUp, FileText } from "lucide-react";
import type { RagCitation } from "@/lib/types";

export function CitationBadge({ citation }: { citation: RagCitation }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="rounded-[6px] border border-[#E5E7EB] bg-[#F9FAFB]">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-[#F3F4F6] transition-colors"
      >
        <div className="flex min-w-0 items-center gap-2">
          <FileText className="h-3.5 w-3.5 shrink-0 text-[#2563EB]" aria-hidden="true" />
          <span className="truncate font-mono text-[12px] font-medium text-[#2563EB]">
            [{citation.filename}, Page {citation.page_number}]
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="font-mono text-[11px] text-[#4B5563]">
            {Math.round(citation.similarity * 100)}% match
          </span>
          {expanded ? (
            <ChevronUp className="h-3.5 w-3.5 text-[#4B5563]" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 text-[#4B5563]" aria-hidden="true" />
          )}
        </div>
      </button>
      {expanded && (
        <div className="border-t border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2.5 text-[12px] leading-[18px] text-[#4B5563]">
          &ldquo;{citation.excerpt}&rdquo;
        </div>
      )}
    </div>
  );
}
