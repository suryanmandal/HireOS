"use client";

import React, { useId, useState } from "react";
import { FileText, Upload, X } from "lucide-react";

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_EXT = [".pdf", ".docx"];

export function ResumeUploader({
  file,
  onFileSelect,
  onValidationError,
}: {
  file: File | null;
  onFileSelect: (file: File | null) => void;
  onValidationError: (msg: string | null) => void;
}) {
  const inputId = useId();
  const [dragging, setDragging] = useState(false);

  function validateAndApply(candidateFile: File | null) {
    if (!candidateFile) return;
    const lower = candidateFile.name.toLowerCase();
    const validExt = ALLOWED_EXT.some((ext) => lower.endsWith(ext));
    if (!validExt) {
      onValidationError("Only .pdf and .docx resumes are supported.");
      return;
    }
    if (candidateFile.size > MAX_BYTES) {
      onValidationError("File exceeds the 10 MB maximum upload size.");
      return;
    }
    onValidationError(null);
    onFileSelect(candidateFile);
  }

  return (
    <div>
      <label
        htmlFor={inputId}
        className="block text-[13px] font-medium text-[#111827] mb-1.5"
      >
        Candidate Resume (.pdf or .docx, max 10 MB)
      </label>

      {file ? (
        <div className="flex items-center justify-between gap-3 rounded-[8px] border border-[#E5E7EB] bg-[#F9FAFB] px-3.5 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <FileText className="h-4 w-4 shrink-0 text-[#2563EB]" aria-hidden="true" />
            <div className="min-w-0">
              <p className="truncate text-[13px] font-medium text-[#111827]">
                {file.name}
              </p>
              <p className="font-mono text-[11px] text-[#4B5563]">
                {(file.size / 1024).toFixed(1)} KB
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onFileSelect(null)}
            aria-label="Remove selected resume"
            className="rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] p-1.5 text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111827]"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            validateAndApply(e.dataTransfer.files?.[0] ?? null);
          }}
          className={`rounded-[8px] border border-dashed p-5 text-center transition-colors ${
            dragging
              ? "border-[#2563EB] bg-[#EFF6FF]/40"
              : "border-[#D1D5DB] bg-[#F9FAFB] hover:bg-[#F3F4F6]"
          }`}
        >
          <Upload className="mx-auto h-5 w-5 text-[#4B5563]" aria-hidden="true" />
          <p className="mt-2 text-[13px] font-medium text-[#111827]">
            Drop resume PDF or DOCX here
          </p>
          <p className="mt-0.5 text-[12px] text-[#4B5563]">
            or{" "}
            <label
              htmlFor={inputId}
              className="cursor-pointer font-medium text-[#2563EB] hover:underline"
            >
              browse from computer
            </label>
          </p>
        </div>
      )}

      <input
        id={inputId}
        type="file"
        accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        className="visually-hidden"
        onChange={(e) => validateAndApply(e.target.files?.[0] ?? null)}
      />
    </div>
  );
}
