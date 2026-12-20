"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AlertCircle } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { AppShell } from "@/components/ui/AppShell";
import { DocUploader } from "@/components/rag/DocUploader";
import { PolicyChat, type ChatTurn } from "@/components/rag/PolicyChat";
import { aiApi, ApiClientError } from "@/lib/api";
import type { PolicyDocument } from "@/lib/types";

export default function CopilotPage() {
  const { user } = useAuth();
  const [documents, setDocuments] = useState<PolicyDocument[]>([]);
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [querying, setQuerying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [turns, setTurns] = useState<ChatTurn[]>([]);

  const loadDocuments = useCallback(async () => {
    try {
      const res = await aiApi.listPolicyDocuments();
      setDocuments(res.documents);
    } catch {
      // keep silent until user queries or ai-service is booted
    }
  }, []);

  useEffect(() => {
    void loadDocuments();
  }, [loadDocuments]);

  async function handleUpload(file: File) {
    setError(null);
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      if (user?.email) formData.append("uploaded_by", user.email);
      await aiApi.ingestPolicyDocument(formData);
      await loadDocuments();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Failed to ingest policy document.",
      );
    } finally {
      setUploading(false);
    }
  }

  async function handleDelete(documentId: string) {
    setError(null);
    try {
      await aiApi.deletePolicyDocument(documentId);
      if (selectedDocId === documentId) setSelectedDocId(null);
      await loadDocuments();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Failed to delete policy document.",
      );
    }
  }

  async function handleAsk(question: string) {
    setError(null);
    const userTurn: ChatTurn = {
      id: `user-${Date.now()}`,
      role: "user",
      content: question,
    };
    setTurns((prev) => [...prev, userTurn]);
    setQuerying(true);

    try {
      const res = await aiApi.queryPolicies({
        question,
        top_k: 5,
        document_id: selectedDocId,
      });
      const assistantTurn: ChatTurn = {
        id: `assistant-${Date.now()}`,
        role: "assistant",
        content: res.answer,
        grounded: res.grounded,
        citations: res.citations,
        provider: res.llm_provider_used,
      };
      setTurns((prev) => [...prev, assistantTurn]);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to query HR Policy Copilot.",
      );
    } finally {
      setQuerying(false);
    }
  }

  const selectedDocName =
    documents.find((d) => d.id === selectedDocId)?.filename ?? null;

  return (
    <AppShell
      // Employee first: it is the default guest role for direct visits.
      requiredRole={["employee", "recruiter"]}
      title="HR Policy RAG Copilot"
      subtitle="Citation-backed employee onboarding and handbook assistant powered by pgvector."
    >
      {error && (
        <div
          role="alert"
          className="mb-5 flex items-center gap-2.5 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[13px] text-[#DC2626]"
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <aside className="lg:col-span-4">
          <DocUploader
            documents={documents}
            canManage={user?.role === "recruiter"}
            uploading={uploading}
            selectedDocId={selectedDocId}
            onSelectDocId={setSelectedDocId}
            onUpload={handleUpload}
            onDelete={handleDelete}
            onValidationError={setError}
          />
        </aside>

        <section className="lg:col-span-8">
          <PolicyChat
            turns={turns}
            querying={querying}
            selectedDocumentName={selectedDocName}
            onAsk={handleAsk}
          />
        </section>
      </div>
    </AppShell>
  );
}
