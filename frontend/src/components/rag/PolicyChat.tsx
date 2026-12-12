"use client";

import React, { useId, useState } from "react";
import { BookOpen, Send, ShieldAlert, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { CitationBadge } from "@/components/rag/CitationBadge";
import type { RagCitation } from "@/lib/types";

export interface ChatTurn {
  id: string;
  role: "user" | "assistant";
  content: string;
  grounded?: boolean;
  citations?: RagCitation[];
  provider?: string;
}

const STARTER_QUESTIONS = [
  "How many days of paid time off do full-time employees accrue per year?",
  "What is our paid parental leave policy?",
  "How do remote work reimbursements and home office stipends work?",
];

export function PolicyChat({
  turns,
  querying,
  selectedDocumentName,
  onAsk,
}: {
  turns: ChatTurn[];
  querying: boolean;
  selectedDocumentName: string | null;
  onAsk: (question: string) => Promise<void>;
}) {
  const [question, setQuestion] = useState("");
  const inputId = useId();

  async function submitQuestion(text: string) {
    const trimmed = text.trim();
    if (!trimmed || querying) return;
    setQuestion("");
    await onAsk(trimmed);
  }

  return (
    <div className="flex h-[640px] flex-col rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF]">
      {/* Chat Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] px-5 py-3.5">
        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-[#111827]" aria-hidden="true" />
          <h2 className="text-[15px] font-semibold text-[#111827]">
            HR Policy Assistant
          </h2>
        </div>
        <div className="flex items-center gap-2">
          {selectedDocumentName && (
            <Badge tone="interactive">Scoped: {selectedDocumentName}</Badge>
          )}
          <Badge tone="success">Zero-Hallucination Grounding</Badge>
        </div>
      </div>

      {/* Transcript */}
      <div className="flex-1 overflow-y-auto px-5 py-5 space-y-4">
        {turns.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center px-4">
            <h3 className="text-[16px] font-semibold text-[#111827]">
              Ask anything about company HR policies
            </h3>
            <p className="mt-1.5 max-w-md text-[13px] leading-[20px] text-[#4B5563]">
              Answers are synthesized exclusively from indexed HR handbooks in PostgreSQL <span className="font-mono">pgvector</span> with verifiable page citations.
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2 max-w-xl">
              {STARTER_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void submitQuestion(q)}
                  className="rounded-full border border-[#E5E7EB] bg-[#F9FAFB] px-3.5 py-1.5 text-[12px] font-medium text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111827] transition-colors"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        ) : (
          turns.map((turn) => (
            <div
              key={turn.id}
              className={`flex flex-col ${
                turn.role === "user" ? "items-end" : "items-start"
              }`}
            >
              <div
                className={`max-w-[85%] rounded-[8px] px-4 py-3 text-[14px] leading-[22px] ${
                  turn.role === "user"
                    ? "bg-[#18181B] text-[#FFFFFF]"
                    : "border border-[#E5E7EB] bg-[#FFFFFF] text-[#111827]"
                }`}
              >
                <p className="whitespace-pre-wrap">{turn.content}</p>

                {turn.role === "assistant" && (
                  <div className="mt-3 border-t border-[#E5E7EB] pt-2.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      {turn.grounded ? (
                        <span className="inline-flex items-center gap-1 font-medium text-[#059669]">
                          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                          Verified from policy documents
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-medium text-[#D97706]">
                          <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                          No matching policy context found
                        </span>
                      )}
                      {turn.provider && (
                        <span className="font-mono text-[#9CA3AF]">
                          {turn.provider}
                        </span>
                      )}
                    </div>

                    {turn.citations && turn.citations.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        {turn.citations.map((cit, idx) => (
                          <CitationBadge
                            key={`${cit.filename}-${cit.page_number}-${cit.chunk_index}-${idx}`}
                            citation={cit}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submitQuestion(question);
        }}
        className="border-t border-[#E5E7EB] bg-[#F9FAFB] p-3.5"
      >
        <label htmlFor={inputId} className="visually-hidden">
          Ask an HR policy question
        </label>
        <div className="flex items-end gap-2.5">
          <textarea
            id={inputId}
            rows={2}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                void submitQuestion(question);
              }
            }}
            placeholder="Ask about leave accruals, parental policy, holidays, benefits..."
            className="flex-1 resize-none rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-[14px] text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#2563EB] focus:outline-none"
          />
          <button
            type="submit"
            disabled={querying || !question.trim()}
            className="inline-flex h-[42px] items-center gap-1.5 rounded-[6px] bg-[#18181B] px-4 text-[13px] font-medium text-[#FFFFFF] hover:bg-[#27272A] disabled:opacity-50 transition-colors"
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{querying ? "Searching..." : "Ask"}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
