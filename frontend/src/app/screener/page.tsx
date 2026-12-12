"use client";

import React, { useEffect, useId, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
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
            onSubmit={handleRunScreening}
            className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-[#E5E7EB] pb-3">
              <h2 className="text-[15px] font-semibold text-[#111827]">
                Screening Inputs
              </h2>
              <Badge tone="neutral">Max 10 MB</Badge>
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

            <button
              type="submit"
              disabled={submitting}
              className="flex w-full items-center justify-center gap-2 rounded-[6px] bg-[#18181B] px-4 py-2.5 text-[14px] font-medium text-[#FFFFFF] hover:bg-[#27272A] disabled:opacity-50 transition-colors"
            >
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              <span>{submitting ? "Running LangGraph ATS..." : "Run ATS Screening"}</span>
            </button>
          </form>
        </section>

        {/* Right Pane: Structured Evaluation & Automation */}
        <section className="lg:col-span-7">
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
