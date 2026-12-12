"use client";

import React, { useId, useState } from "react";
import { FileText, Trash2, Upload } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import type { PolicyDocument } from "@/lib/types";

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_EXT = [".pdf", ".docx"];

export function DocUploader({
  documents,
  canManage,
  uploading,
  selectedDocId,
  onSelectDocId,
  onUpload,
  onDelete,
  onValidationError,
}: {
  documents: PolicyDocument[];
  canManage: boolean;
  uploading: boolean;
  selectedDocId: string | null;
  onSelectDocId: (id: string | null) => void;
  onUpload: (file: File) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onValidationError: (msg: string | null) => void;
}) {
  const inputId = useId();
  const [dragging, setDragging] = useState(false);

  async function handleFile(file: File | null) {
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!ALLOWED_EXT.some((ext) => lower.endsWith(ext))) {
      onValidationError("Only .pdf and .docx HR policy documents are accepted.");
      return;
    }
    if (file.size > MAX_BYTES) {
      onValidationError("Policy document exceeds the 10 MB maximum file size.");
      return;
    }
    onValidationError(null);
    await onUpload(file);
  }

  return (
    <div className="rounded-[8px] border border-[#E5E7EB] bg-[#F9FAFB] p-4 space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-[15px] font-semibold text-[#111827]">
            Policy Knowledge Base
          </h2>
          <p className="text-[12px] text-[#4B5563]">
            PostgreSQL pgvector index
          </p>
        </div>
        <Badge tone="neutral" mono>
          {documents.length} docs
        </Badge>
      </div>

      {canManage && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void handleFile(e.dataTransfer.files?.[0] ?? null);
          }}
          className={`rounded-[8px] border border-dashed p-4 text-center transition-colors ${
            dragging
              ? "border-[#2563EB] bg-[#EFF6FF]/40"
              : "border-[#D1D5DB] bg-[#FFFFFF]"
          }`}
        >
          <Upload className="mx-auto h-4 w-4 text-[#4B5563]" aria-hidden="true" />
          <p className="mt-1.5 text-[12px] font-medium text-[#111827]">
            {uploading ? "Chunking & embedding..." : "Upload HR Handbook (.pdf / .docx)"}
          </p>
          <label
            htmlFor={inputId}
            className="mt-1 inline-block cursor-pointer text-[12px] font-medium text-[#2563EB] hover:underline"
          >
            Select file (max 10 MB)
          </label>
          <input
            id={inputId}
            type="file"
            disabled={uploading}
            accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            className="visually-hidden"
            onChange={(e) => {
              void handleFile(e.target.files?.[0] ?? null);
              e.target.value = "";
            }}
          />
        </div>
      )}

      <div className="space-y-2">
        <div className="flex items-center justify-between text-[12px] font-medium text-[#4B5563]">
          <span>Indexed Documents</span>
          {selectedDocId && (
            <button
              type="button"
              onClick={() => onSelectDocId(null)}
              className="text-[#2563EB] hover:underline"
            >
              Search all
            </button>
          )}
        </div>

        {documents.length === 0 ? (
          <div className="rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] p-4 text-center text-[12px] text-[#4B5563]">
            {canManage
              ? "No HR policies uploaded yet. Upload a handbook PDF to enable grounded Q&A."
              : "No HR policy documents have been indexed yet. Ask a Recruiter or HR admin to upload handbooks."}
          </div>
        ) : (
          <ul className="space-y-2">
            {documents.map((doc) => {
              const selected = selectedDocId === doc.id;
              return (
                <li
                  key={doc.id}
                  className={`rounded-[6px] border p-3 transition-colors ${
                    selected
                      ? "border-[#2563EB] bg-[#FFFFFF]"
                      : "border-[#E5E7EB] bg-[#FFFFFF] hover:border-[#D1D5DB]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        onSelectDocId(selected ? null : doc.id)
                      }
                      className="flex min-w-0 flex-1 items-start gap-2 text-left"
                    >
                      <FileText
                        className={`mt-0.5 h-4 w-4 shrink-0 ${
                          selected ? "text-[#2563EB]" : "text-[#9CA3AF]"
                        }`}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium text-[#111827]">
                          {doc.filename}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-[#4B5563]">
                          {doc.page_count}p · {doc.chunk_count} chunks
                        </p>
                      </div>
                    </button>

                    {canManage && (
                      <button
                        type="button"
                        onClick={() => void onDelete(doc.id)}
                        aria-label={`Delete ${doc.filename}`}
                        className="rounded-[4px] p-1 text-[#9CA3AF] hover:bg-[#FEF2F2] hover:text-[#DC2626]"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
