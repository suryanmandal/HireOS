"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Files,
  X,
  Mail,
  Send,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { AppShell } from "@/components/ui/AppShell";
import { Badge } from "@/components/ui/Badge";
import { ResumeUploader } from "@/components/ats/ResumeUploader";
import { ScoreGauge } from "@/components/ats/ScoreGauge";
import { SkillGapMatrix } from "@/components/ats/SkillGapMatrix";
import { aiApi, ApiClientError, pipelineApi } from "@/lib/api";
import type { AtsScreenResponse, Job } from "@/lib/types";

interface BulkResult {
  fileName: string;
  result: AtsScreenResponse | null;
  error: string | null;
}

const BULK_MAX_BYTES = 10 * 1024 * 1024;

export default function ScreenerPage() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string>("");
  const [jobTitle, setJobTitle] = useState("Senior AI Systems Engineer");
  const [jobDescription, setJobDescription] = useState(
    "We are hiring a Senior AI Systems Engineer with 4+ years of production experience in Python, FastAPI, LangGraph, PostgreSQL (pgvector), RAG pipelines, TypeScript, and Docker.",
  );
  const [file, setFile] = useState<File | null>(null);
  const [resumeText, setResumeText] = useState("");
  const [candidateEmail, setCandidateEmail] = useState("");
  const [usePastedText, setUsePastedText] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AtsScreenResponse | null>(null);

  // Bulk screening state
  const [bulkMode, setBulkMode] = useState(false);
  const [bulkFiles, setBulkFiles] = useState<File[]>([]);
  const [bulkRunning, setBulkRunning] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{
    done: number;
    total: number;
    currentFile: string | null;
  } | null>(null);
  const [bulkResults, setBulkResults] = useState<BulkResult[]>([]);
  const bulkInputRef = useRef<HTMLInputElement>(null);

  const [inviteSubject, setInviteSubject] = useState("");
  const [inviteBody, setInviteBody] = useState("");
  const [inviteSent, setInviteSent] = useState(false);
  const [sendingInvite, setSendingInvite] = useState(false);

  const roleSelectId = useId();
  const titleInputId = useId();
  const jdInputId = useId();
  const emailInputId = useId();

  useEffect(() => {
    pipelineApi
      .listJobs()
      .then((res) => {
        setJobs(res.jobs);
        if (res.jobs.length > 0) {
          setSelectedJobId(res.jobs[0].id);
          setJobTitle(res.jobs[0].title);
          setJobDescription(res.jobs[0].description);
        }
      })
      .catch(() => {
        // Screener still works standalone with custom JD if backend-node isn't seeded
      });
  }, []);

  function handleSelectJob(jobId: string) {
    setSelectedJobId(jobId);
    const match = jobs.find((j) => j.id === jobId);
    if (match) {
      setJobTitle(match.title);
      setJobDescription(match.description);
    }
  }

  async function handleRunScreening(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setInviteSent(false);

    if (!usePastedText && !file) {
      setError("Upload a candidate resume (.pdf or .docx) or switch to pasted resume text.");
      return;
    }
    if (usePastedText && resumeText.trim().length < 40) {
      setError("Pasted resume text must be at least 40 characters.");
      return;
    }

    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append("job_title", jobTitle.trim());
      formData.append("job_description", jobDescription.trim());
      if (selectedJobId) formData.append("job_id", selectedJobId);
      if (candidateEmail.trim()) formData.append("candidate_email", candidateEmail.trim());
      formData.append("persist", "true");

      if (usePastedText) {
        formData.append("resume_text", resumeText.trim());
      } else if (file) {
        formData.append("file", file);
      }

      const data = await aiApi.screenResume(formData);
      setResult(data);
      setInviteSubject(data.draft_invite_subject ?? "");
      setInviteBody(data.draft_invite_body ?? "");
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "ATS screening request failed. Verify ai-service is running.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  function handleBulkFilesSelected(fileList: FileList | null) {
    if (!fileList) return;
    const accepted: File[] = [];
    const rejected: string[] = [];
    for (const candidate of Array.from(fileList)) {
      const lower = candidate.name.toLowerCase();
      if (!lower.endsWith(".pdf") && !lower.endsWith(".docx")) {
        rejected.push(`${candidate.name} (only .pdf/.docx)`);
      } else if (candidate.size > BULK_MAX_BYTES) {
        rejected.push(`${candidate.name} (over 10 MB)`);
      } else {
        accepted.push(candidate);
      }
    }
    setBulkFiles((prev) => [...prev, ...accepted]);
    setError(
      rejected.length > 0 ? `Skipped: ${rejected.join(", ")}` : null,
    );
  }

  async function handleRunBulkScreening() {
    setError(null);
    if (bulkFiles.length === 0) {
      setError("Add at least one resume (.pdf or .docx) for bulk screening.");
      return;
    }
    if (jobDescription.trim().length < 20) {
      setError("Add a job description (at least 20 characters) to screen against.");
      return;
    }
    setBulkRunning(true);
    setBulkResults([]);
    const collected: BulkResult[] = [];
    // Sequential on purpose: one AI screening at a time, with progress.
    for (let i = 0; i < bulkFiles.length; i += 1) {
      const bulkFile = bulkFiles[i];
      setBulkProgress({
        done: i,
        total: bulkFiles.length,
        currentFile: bulkFile.name,
      });
      try {
        const formData = new FormData();
        formData.append("job_title", jobTitle.trim());
        formData.append("job_description", jobDescription.trim());
        if (selectedJobId) formData.append("job_id", selectedJobId);
        formData.append("persist", "true");
        formData.append("file", bulkFile);
        const data = await aiApi.screenResume(formData);
        collected.push({ fileName: bulkFile.name, result: data, error: null });
      } catch (err) {
        collected.push({
          fileName: bulkFile.name,
          result: null,
          error:
            err instanceof ApiClientError
              ? err.message
              : "Screening failed for this file.",
        });
      }
      setBulkResults([...collected]);
      setBulkProgress({
        done: i + 1,
        total: bulkFiles.length,
        currentFile: null,
      });
    }
    setBulkRunning(false);
  }

  const rankedBulkResults = [...bulkResults].sort((a, b) => {
    if (a.result && b.result) return b.result.fit_score - a.result.fit_score;
    if (a.result) return -1;
    if (b.result) return 1;
    return 0;
  });

  async function handleTriggerInvite() {
    if (!result) return;
    if (!result.candidate_id) {
      setInviteSent(true);
      return;
    }
    setSendingInvite(true);
    setError(null);
    try {
      await pipelineApi.sendShortlistInvite(result.candidate_id, {
        subject: inviteSubject,
        body: inviteBody,
        recipientEmail: result.candidate_email ?? undefined,
      });
      setInviteSent(true);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Failed to save interview invite.",
      );
    } finally {
      setSendingInvite(false);
    }
  }

  return (
    <AppShell
      requiredRole="recruiter"
      title="ATS Resume & JD Screener"
      subtitle="Multi-agent LangGraph pipeline: parse_resume → score_ats_fit → generate_gap_and_questions."
    >
      {error && (
        <div
          role="alert"
          aria-live="polite"
          className="mb-5 flex items-start gap-2.5 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[13px] text-[#DC2626]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Pane: JD & Resume Inputs */}
        <section className="lg:col-span-5">
          <form
            onSubmit={(e) => {
              if (bulkMode) {
                e.preventDefault();
                void handleRunBulkScreening();
              } else {
                void handleRunScreening(e);
              }
            }}
            className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-[#E5E7EB] pb-3">
              <h2 className="text-[15px] font-semibold text-[#111827]">
                Screening Inputs
              </h2>
              <Badge tone="neutral">Max 10 MB</Badge>
            </div>

            <div
              role="tablist"
              aria-label="Screening mode"
              className="inline-flex rounded-[6px] border border-[#E5E7EB] bg-[#F9FAFB] p-0.5"
            >
              {(
                [
                  { bulk: false, label: "Single resume" },
                  { bulk: true, label: "Bulk (multiple files)" },
                ] as const
              ).map((mode) => (
                <button
                  key={mode.label}
                  type="button"
                  role="tab"
                  aria-selected={bulkMode === mode.bulk}
                  disabled={bulkRunning || submitting}
                  onClick={() => setBulkMode(mode.bulk)}
                  className={`rounded-[4px] px-3 py-1 text-[12px] font-medium transition-colors disabled:opacity-50 ${
                    bulkMode === mode.bulk
                      ? "bg-[#FFFFFF] text-[#111827] border border-[#E5E7EB]"
                      : "text-[#4B5563] hover:text-[#111827] border border-transparent"
                  }`}
                >
                  {mode.label}
                </button>
              ))}
            </div>

            {jobs.length > 0 && (
              <div>
                <label
                  htmlFor={roleSelectId}
                  className="block text-[13px] font-medium text-[#111827] mb-1.5"
                >
                  Load Active Requisition
                </label>
                <select
                  id={roleSelectId}
                  value={selectedJobId}
                  onChange={(e) => handleSelectJob(e.target.value)}
                  className="w-full rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-[14px] text-[#111827] focus:border-[#2563EB] focus:outline-none"
                >
                  {jobs.map((job) => (
                    <option key={job.id} value={job.id}>
                      {job.title} ({job.department})
                    </option>
                  ))}
                  <option value="">Custom Job Description</option>
                </select>
              </div>
            )}

            <div>
              <label
                htmlFor={titleInputId}
                className="block text-[13px] font-medium text-[#111827] mb-1.5"
              >
                Role Title
              </label>
              <input
                id={titleInputId}
                type="text"
                required
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
                className="w-full rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-[14px] text-[#111827] focus:border-[#2563EB] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor={jdInputId}
                className="block text-[13px] font-medium text-[#111827] mb-1.5"
              >
                Job Description & Required Skills
              </label>
              <textarea
                id={jdInputId}
                required
                minLength={20}
                rows={5}
                value={jobDescription}
                onChange={(e) => setJobDescription(e.target.value)}
                className="w-full rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-[14px] leading-[22px] text-[#111827] focus:border-[#2563EB] focus:outline-none"
              />
            </div>

            {bulkMode ? (
              <div>
                <span className="mb-1.5 block text-[13px] font-medium text-[#111827]">
                  Candidate Resumes (.pdf or .docx, max 10 MB each)
                </span>
                <div className="rounded-[8px] border border-dashed border-[#D1D5DB] bg-[#F9FAFB] p-5 text-center">
                  <Files className="mx-auto h-5 w-5 text-[#4B5563]" aria-hidden="true" />
                  <p className="mt-2 text-[13px] font-medium text-[#111827]">
                    Add multiple resumes to screen against the job above
                  </p>
                  <button
                    type="button"
                    disabled={bulkRunning}
                    onClick={() => bulkInputRef.current?.click()}
                    className="mt-1 text-[12px] font-medium text-[#2563EB] hover:underline disabled:opacity-50"
                  >
                    browse from computer
                  </button>
                  <input
                    ref={bulkInputRef}
                    type="file"
                    multiple
                    accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                    className="visually-hidden"
                    aria-label="Select multiple resume files"
                    onChange={(e) => {
                      handleBulkFilesSelected(e.target.files);
                      e.target.value = "";
                    }}
                  />
                </div>
                {bulkFiles.length > 0 && (
                  <ul className="mt-3 space-y-1.5">
                    {bulkFiles.map((bulkFile, idx) => (
                      <li
                        key={`${bulkFile.name}-${idx}`}
                        className="flex items-center justify-between gap-3 rounded-[6px] border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-2"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <FileText className="h-4 w-4 shrink-0 text-[#2563EB]" aria-hidden="true" />
                          <span className="truncate text-[13px] text-[#111827]">
                            {bulkFile.name}
                          </span>
                          <span className="shrink-0 font-mono text-[11px] text-[#4B5563]">
                            {(bulkFile.size / 1024).toFixed(1)} KB
                          </span>
                        </span>
                        <button
                          type="button"
                          disabled={bulkRunning}
                          onClick={() =>
                            setBulkFiles((prev) =>
                              prev.filter((_, i) => i !== idx),
                            )
                          }
                          aria-label={`Remove ${bulkFile.name}`}
                          className="shrink-0 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] p-1 text-[#4B5563] hover:text-[#DC2626] disabled:opacity-50"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {bulkProgress && (
                  <div className="mt-3" aria-live="polite">
                    <p className="text-[13px] font-medium text-[#111827]">
                      {bulkRunning
                        ? `Screening ${Math.min(bulkProgress.done + 1, bulkProgress.total)} of ${bulkProgress.total}${
                            bulkProgress.currentFile
                              ? ` — ${bulkProgress.currentFile}`
                              : ""
                          }`
                        : `Done: ${bulkProgress.done} of ${bulkProgress.total} screened`}
                    </p>
                    <div
                      className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[#E5E7EB]"
                      role="progressbar"
                      aria-label="Bulk screening progress"
                      aria-valuenow={bulkProgress.done}
                      aria-valuemin={0}
                      aria-valuemax={bulkProgress.total}
                    >
                      <div
                        className="h-full rounded-full bg-[#2563EB] transition-all duration-300"
                        style={{
                          width: `${
                            bulkProgress.total > 0
                              ? (bulkProgress.done / bulkProgress.total) * 100
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
            ) : (
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-[12px] font-medium text-[#4B5563]">
                  Resume Source
                </span>
                <button
                  type="button"
                  onClick={() => setUsePastedText((prev) => !prev)}
                  className="text-[12px] font-medium text-[#2563EB] hover:underline"
                >
                  {usePastedText ? "Switch to PDF/DOCX upload" : "Paste resume text instead"}
                </button>
              </div>

              {usePastedText ? (
                <textarea
                  rows={6}
                  aria-label="Paste resume text"
                  placeholder="Paste plain resume text here..."
                  value={resumeText}
                  onChange={(e) => setResumeText(e.target.value)}
                  className="w-full rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-[13px] leading-[20px] text-[#111827] focus:border-[#2563EB] focus:outline-none"
                />
              ) : (
                <ResumeUploader
                  file={file}
                  onFileSelect={setFile}
                  onValidationError={setError}
                />
              )}
            </div>
            )}

            {!bulkMode && (
            <div>
              <label
                htmlFor={emailInputId}
                className="block text-[13px] font-medium text-[#111827] mb-1.5"
              >
                Candidate Email (optional override)
              </label>
              <input
                id={emailInputId}
                type="email"
                spellCheck={false}
                value={candidateEmail}
                onChange={(e) => setCandidateEmail(e.target.value)}
                placeholder="candidate@example.com"
                className="w-full rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-[14px] text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#2563EB] focus:outline-none"
              />
            </div>
            )}

            <button
              type="submit"
              disabled={submitting || bulkRunning}
              className="flex w-full items-center justify-center gap-2 rounded-[6px] bg-[#18181B] px-4 py-2.5 text-[14px] font-medium text-[#FFFFFF] hover:bg-[#27272A] disabled:opacity-50 transition-colors"
            >
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              <span>
                {bulkMode
                  ? bulkRunning
                    ? `Screening ${bulkProgress ? `${Math.min(bulkProgress.done + 1, bulkProgress.total)}/${bulkProgress.total}` : ""}...`
                    : `Run bulk screening (${bulkFiles.length} file${bulkFiles.length === 1 ? "" : "s"})`
                  : submitting
                    ? "Running LangGraph ATS..."
                    : "Run ATS Screening"}
              </span>
            </button>
          </form>
        </section>

        {/* Right Pane: Structured Evaluation & Automation */}
        <section className="lg:col-span-7">
          {bulkResults.length > 0 && (
            <div className="mb-5 rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-5">
              <h2 className="text-[15px] font-semibold text-[#111827]">
                Bulk results — ranked by fit score
              </h2>
              <p className="mt-1 text-[13px] text-[#4B5563]">
                {bulkResults.filter((r) => r.result).length} screened
                {bulkResults.some((r) => r.error)
                  ? `, ${bulkResults.filter((r) => r.error).length} failed`
                  : ""}
                . Select a candidate to see the full evaluation below.
              </p>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full border-collapse text-left">
                  <thead className="border-b border-[#E5E7EB] bg-[#F9FAFB]">
                    <tr>
                      <th scope="col" className="px-3 py-2 text-[12px] font-medium text-[#4B5563]">Rank / Candidate</th>
                      <th scope="col" className="px-3 py-2 text-[12px] font-medium text-[#4B5563]">Fit</th>
                      <th scope="col" className="px-3 py-2 text-[12px] font-medium text-[#4B5563]">Status</th>
                      <th scope="col" className="px-3 py-2 text-[12px] font-medium text-[#4B5563]">Skills</th>
                      <th scope="col" className="px-3 py-2 text-[12px] font-medium text-[#4B5563] text-right">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E7EB]">
                    {rankedBulkResults.map((entry, idx) =>
                      entry.result ? (
                        <tr key={`${entry.fileName}-${idx}`} className="hover:bg-[#F3F4F6]/60">
                          <th scope="row" className="px-3 py-2.5 font-normal">
                            <div className="text-[13px] font-medium text-[#111827]">
                              <span className="mr-1.5 font-mono text-[11px] text-[#9CA3AF]">#{idx + 1}</span>
                              {entry.result.candidate_name}
                            </div>
                            <div className="text-[11px] text-[#9CA3AF]">{entry.fileName}</div>
                          </th>
                          <td className="px-3 py-2.5">
                            <Badge
                              tone={
                                entry.result.fit_score >= 75
                                  ? "success"
                                  : entry.result.fit_score >= 55
                                    ? "warning"
                                    : "danger"
                              }
                              mono
                            >
                              {entry.result.fit_score}/100
                            </Badge>
                          </td>
                          <td className="px-3 py-2.5 text-[12px] text-[#4B5563]">
                            {entry.result.status}
                          </td>
                          <td className="px-3 py-2.5 text-[12px] text-[#4B5563]">
                            <span className="font-mono text-[#059669]">
                              {entry.result.matched_skills.length} matched
                            </span>
                            <span className="mx-1 text-[#D1D5DB]">·</span>
                            <span className="font-mono text-[#DC2626]">
                              {entry.result.missing_skills.length} missing
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                if (!entry.result) return;
                                setResult(entry.result);
                                setInviteSubject(entry.result.draft_invite_subject ?? "");
                                setInviteBody(entry.result.draft_invite_body ?? "");
                                setInviteSent(false);
                              }}
                              className="rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-2.5 py-1 text-[12px] font-medium text-[#2563EB] hover:bg-[#F3F4F6]"
                            >
                              Inspect
                            </button>
                          </td>
                        </tr>
                      ) : (
                        <tr key={`${entry.fileName}-${idx}`} className="bg-[#FEF2F2]/50">
                          <th scope="row" className="px-3 py-2.5 font-normal">
                            <div className="text-[13px] font-medium text-[#111827]">{entry.fileName}</div>
                          </th>
                          <td colSpan={4} className="px-3 py-2.5 text-[12px] text-[#DC2626]">
                            {entry.error ?? "Screening failed for this file."}
                          </td>
                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {!result ? (
            <div className="flex h-full min-h-[420px] flex-col items-center justify-center rounded-[8px] border border-[#E5E7EB] bg-[#F9FAFB] p-8 text-center">
              <Sparkles className="h-7 w-7 text-[#9CA3AF]" aria-hidden="true" />
              <h2 className="mt-3 text-[16px] font-semibold text-[#111827]">
                Ready for Autonomous Screening
              </h2>
              <p className="mt-1.5 max-w-md text-[13px] leading-[20px] text-[#4B5563]">
                Upload a candidate PDF/DOCX and select a job requisition on the left. HireOS executes a 3-node LangGraph workflow with demographic bias redaction and Pydantic v2 structured output.
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Top Score Card */}
              <div className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-5">
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5E7EB] pb-4 mb-4">
                  <div>
                    <h2 className="text-[18px] font-semibold text-[#111827]">
                      {result.candidate_name}
                    </h2>
                    <p className="text-[13px] text-[#4B5563]">
                      {result.role_title}
                      {result.candidate_email ? ` · ${result.candidate_email}` : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="neutral" mono>
                      {result.llm_provider_used}
                    </Badge>
                    {result.bias_audit_passed && (
                      <Badge tone="success">
                        <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                        Bias Guardrail Active
                      </Badge>
                    )}
                  </div>
                </div>

                <ScoreGauge score={result.fit_score} status={result.status} />

                <p className="mt-4 rounded-[6px] border border-[#E5E7EB] bg-[#F9FAFB] p-3 text-[13px] leading-[20px] text-[#4B5563]">
                  {result.summary}
                </p>

                {result.warnings.length > 0 && (
                  <div className="mt-3 rounded-[6px] border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-[12px] text-[#D97706]">
                    {result.warnings.join(" ")}
                  </div>
                )}
              </div>

              {/* Skill Matrix & ATS Formatting */}
              <div className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-5">
                <h2 className="text-[15px] font-semibold text-[#111827] mb-3">
                  Skill Gap Matrix & Parsability
                </h2>
                <SkillGapMatrix
                  matched={result.matched_skills}
                  partial={result.partial_skills}
                  missing={result.missing_skills}
                  formattingChecks={result.ats_formatting_checks}
                />
              </div>

              {/* Strengths & Gaps */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-4">
                  <h3 className="text-[14px] font-semibold text-[#111827] mb-2">
                    Key Strengths
                  </h3>
                  <ul className="space-y-1.5 text-[13px] text-[#4B5563] list-disc pl-4">
                    {result.strengths.map((s, idx) => (
                      <li key={idx}>{s}</li>
                    ))}
                  </ul>
                </div>
                <div className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-4">
                  <h3 className="text-[14px] font-semibold text-[#111827] mb-2">
                    Identified Gaps
                  </h3>
                  <ul className="space-y-1.5 text-[13px] text-[#4B5563] list-disc pl-4">
                    {result.gaps.map((g, idx) => (
                      <li key={idx}>{g}</li>
                    ))}
                  </ul>
                </div>
              </div>

              {/* 5 Tailored Interview Questions */}
              <div className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-5">
                <h2 className="text-[15px] font-semibold text-[#111827] mb-3">
                  5 Tailored Interview Questions
                </h2>
                <ol className="space-y-2.5">
                  {result.interview_questions.map((q, idx) => (
                    <li
                      key={idx}
                      className="rounded-[6px] border border-[#E5E7EB] bg-[#F9FAFB] p-3.5"
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="font-mono text-[12px] font-semibold text-[#2563EB]">
                          Q{idx + 1} · {q.category}
                        </span>
                        <Badge tone="neutral">{q.target_skill}</Badge>
                      </div>
                      <p className="text-[13px] leading-[20px] text-[#111827]">
                        {q.question}
                      </p>
                    </li>
                  ))}
                </ol>
              </div>

              {/* Automated Shortlist & Interview Invite Trigger (fit_score >= 75) */}
              {result.fit_score >= 75 && (
                <div className="rounded-[8px] border border-[#A7F3D0] bg-[#ECFDF5]/60 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2">
                      <Mail className="h-4 w-4 text-[#059669]" aria-hidden="true" />
                      <h2 className="text-[15px] font-semibold text-[#111827]">
                        Shortlist & Draft Interview Invite
                      </h2>
                    </div>
                    <Badge tone="success">Triggered: Fit ≥ 75</Badge>
                  </div>

                  <div className="space-y-3">
                    <div>
                      <label className="block text-[12px] font-medium text-[#4B5563] mb-1">
                        Email Subject
                      </label>
                      <input
                        type="text"
                        value={inviteSubject}
                        onChange={(e) => setInviteSubject(e.target.value)}
                        className="w-full rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-[13px] text-[#111827]"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium text-[#4B5563] mb-1">
                        Email Body
                      </label>
                      <textarea
                        rows={5}
                        value={inviteBody}
                        onChange={(e) => setInviteBody(e.target.value)}
                        className="w-full rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-[13px] leading-[20px] text-[#111827]"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      {inviteSent ? (
                        <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#059669]">
                          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                          Shortlist invite recorded & ready to dispatch
                        </span>
                      ) : (
                        <span className="text-[12px] text-[#4B5563]">
                          Auto-populated with candidate name, role, and matched skill highlights.
                        </span>
                      )}
                      <button
                        type="button"
                        disabled={sendingInvite}
                        onClick={handleTriggerInvite}
                        className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#18181B] px-4 py-2 text-[13px] font-medium text-[#FFFFFF] hover:bg-[#27272A] disabled:opacity-50"
                      >
                        <Send className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {sendingInvite
                            ? "Sending..."
                            : inviteSent
                              ? "Invite Saved"
                              : "Approve & Send Invite"}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}
