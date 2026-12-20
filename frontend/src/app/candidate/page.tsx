"use client";

import React, { useCallback, useEffect, useId, useState } from "react";
import {
  AlertCircle,
  Briefcase,
  Building2,
  CheckCircle2,
  FileCheck2,
  History,
  Lightbulb,
  Sparkles,
  Trash2,
} from "lucide-react";
import { AppShell } from "@/components/ui/AppShell";
import { useAuth } from "@/components/auth/AuthProvider";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { ResumeUploader } from "@/components/ats/ResumeUploader";
import { ScoreGauge } from "@/components/ats/ScoreGauge";
import { SkillGapMatrix } from "@/components/ats/SkillGapMatrix";
import { aiApi, ApiClientError, candidateApi, pipelineApi } from "@/lib/api";
import type {
  ApplicationStage,
  CandidateAnalyzeResponse,
  CandidateApplication,
  CandidateSuggestion,
  Job,
  SavedAnalysis,
  ScoreBreakdownEntry,
} from "@/lib/types";

/**
 * Local score history. Privacy rule: only the date, target role and the two
 * scores are ever persisted — never resume text, job description, name or
 * email.
 */
const HISTORY_STORAGE_KEY = "hireos_candidate_score_history";
const HISTORY_LIMIT = 10;

interface ScoreHistoryEntry {
  date: string;
  targetRole: string;
  resumeHealthScore: number;
  jobFitScore: number | null;
}

function loadHistory(): ScoreHistoryEntry[] {
  try {
    const raw = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is ScoreHistoryEntry =>
        typeof entry === "object" &&
        entry !== null &&
        typeof (entry as ScoreHistoryEntry).date === "string" &&
        typeof (entry as ScoreHistoryEntry).targetRole === "string" &&
        typeof (entry as ScoreHistoryEntry).resumeHealthScore === "number" &&
        ((entry as ScoreHistoryEntry).jobFitScore === null ||
          typeof (entry as ScoreHistoryEntry).jobFitScore === "number"),
    );
  } catch {
    return [];
  }
}

function scoreStatus(score: number): string {
  if (score >= 75) return "Strong";
  if (score >= 55) return "Developing";
  return "Needs work";
}

function stageTone(stage: ApplicationStage): BadgeTone {
  switch (stage) {
    case "Shortlisted":
    case "Hired":
      return "success";
    case "Interview":
    case "Screening":
      return "interactive";
    case "Rejected":
    case "Withdrawn":
      return "danger";
    default:
      return "neutral";
  }
}

function formatDate(value?: string): string {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

const CONSENT_SAVE_TEXT =
  "I consent to HireOS saving this analysis — including my resume text, scores and the job description I provided — so I can revisit it later. I can delete it at any time.";
const CONSENT_APPLY_TEXT =
  "I consent to HireOS sharing my resume, scores and analysis with the recruiter for this role, and storing my application so I can track its stage. I can withdraw/delete it at any time.";

function prettifyBreakdownKey(key: string): string {
  return key
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function BreakdownList({
  entries,
}: {
  entries: Record<string, ScoreBreakdownEntry>;
}) {
  const rows = Object.entries(entries);
  if (rows.length === 0) {
    return (
      <p className="text-[13px] text-[#9CA3AF]">
        No breakdown was returned for this score.
      </p>
    );
  }
  return (
    <ul className="space-y-3">
      {rows.map(([key, entry]) => {
        const pct =
          entry.max_score > 0
            ? Math.max(0, Math.min(100, (entry.score / entry.max_score) * 100))
            : 0;
        const barColor =
          pct >= 75 ? "#059669" : pct >= 55 ? "#D97706" : "#DC2626";
        return (
          <li key={key}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-[13px] font-medium text-[#111827]">
                {prettifyBreakdownKey(key)}
              </span>
              <span className="font-mono text-[12px] text-[#4B5563]">
                {Math.round(entry.score)} / {Math.round(entry.max_score)}
              </span>
            </div>
            <div
              className="mt-1 h-1.5 overflow-hidden rounded-full bg-[#E5E7EB]"
              role="progressbar"
              aria-label={prettifyBreakdownKey(key)}
              aria-valuenow={Math.round(pct)}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{ width: `${pct}%`, backgroundColor: barColor }}
              />
            </div>
            {entry.detail && (
              <p className="mt-1 text-[12px] leading-[18px] text-[#4B5563]">
                {entry.detail}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const PRIORITY_ORDER: Record<CandidateSuggestion["priority"], number> = {
  high: 0,
  medium: 1,
  low: 2,
};

const PRIORITY_TONE: Record<CandidateSuggestion["priority"], BadgeTone> = {
  high: "danger",
  medium: "warning",
  low: "neutral",
};

function SuggestionsList({
  suggestions,
}: {
  suggestions: CandidateSuggestion[];
}) {
  if (suggestions.length === 0) {
    return (
      <p className="text-[13px] text-[#4B5563]">
        No improvement suggestions — this resume is in good shape.
      </p>
    );
  }
  const sorted = [...suggestions].sort(
    (a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority],
  );
  return (
    <ol className="space-y-2.5">
      {sorted.map((suggestion, idx) => (
        <li
          key={`${suggestion.title}-${idx}`}
          className="rounded-[6px] border border-[#E5E7EB] bg-[#F9FAFB] p-3.5"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={PRIORITY_TONE[suggestion.priority]}>
              {suggestion.priority} priority
            </Badge>
            <span className="text-[13px] font-semibold text-[#111827]">
              {suggestion.title}
            </span>
          </div>
          <p className="mt-1.5 text-[13px] leading-[20px] text-[#4B5563]">
            {suggestion.detail}
          </p>
        </li>
      ))}
    </ol>
  );
}

export default function CandidatePage() {
  const { user } = useAuth();
  const [file, setFile] = useState<File | null>(null);
  const [resumeText, setResumeText] = useState("");
  const [usePastedText, setUsePastedText] = useState(false);
  const [jobTitle, setJobTitle] = useState("");
  const [jobDescription, setJobDescription] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CandidateAnalyzeResponse | null>(null);
  const [history, setHistory] = useState<ScoreHistoryEntry[]>([]);

  // Snapshot of the inputs behind the latest analysis, so save/apply use
  // exactly what was analysed even if the form is edited afterwards.
  const [lastAnalysisMeta, setLastAnalysisMeta] = useState<{
    resumeFilename: string;
    resumeText?: string;
    targetRole?: string;
    jobDescription?: string;
  } | null>(null);
  const [saveConsent, setSaveConsent] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAnalyses, setSavedAnalyses] = useState<SavedAnalysis[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [applications, setApplications] = useState<CandidateApplication[]>([]);
  const [applyConsent, setApplyConsent] = useState(false);
  const [applyingJobId, setApplyingJobId] = useState<string | null>(null);
  const [dataError, setDataError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [deletingData, setDeletingData] = useState(false);

  const titleInputId = useId();
  const jdInputId = useId();
  const resumeTextId = useId();

  useEffect(() => {
    setHistory(loadHistory());
  }, []);

  function recordHistory(data: CandidateAnalyzeResponse) {
    const entry: ScoreHistoryEntry = {
      date: new Date().toISOString(),
      targetRole:
        data.target_role?.trim() ||
        data.role_title?.trim() ||
        jobTitle.trim() ||
        "General resume",
      resumeHealthScore: Math.round(data.resume_health_score),
      jobFitScore:
        data.job_fit_score === null ? null : Math.round(data.job_fit_score),
    };
    setHistory((prev) => {
      const next = [entry, ...prev].slice(0, HISTORY_LIMIT);
      try {
        window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // History is best-effort; analysis results still display.
      }
      return next;
    });
  }

  function clearHistory() {
    try {
      window.localStorage.removeItem(HISTORY_STORAGE_KEY);
    } catch {
      // Ignore storage errors; state below still clears the list.
    }
    setHistory([]);
  }

  const loadCandidateData = useCallback(async () => {
    const [analysesRes, applicationsRes, jobsRes] = await Promise.allSettled([
      candidateApi.listAnalyses(),
      candidateApi.listApplications(),
      pipelineApi.listJobs(),
    ]);
    const failures: string[] = [];
    if (analysesRes.status === "fulfilled") {
      setSavedAnalyses(analysesRes.value.analyses);
    } else {
      failures.push("saved analyses");
    }
    if (applicationsRes.status === "fulfilled") {
      setApplications(applicationsRes.value.applications);
    } else {
      failures.push("your applications");
    }
    if (jobsRes.status === "fulfilled") {
      setJobs(jobsRes.value.jobs.filter((job) => job.status === "active"));
    } else {
      failures.push("open jobs");
    }
    setDataError(
      failures.length > 0
        ? `Couldn't load ${failures.join(", ")} from the backend. Your resume analysis above still works — check the backend is running and refresh.`
        : null,
    );
  }, []);

  // Reload once the (guest) candidate session/token is established.
  const sessionKey = user ? `${user.id}:${user.role}` : "";
  useEffect(() => {
    if (user?.role === "candidate") void loadCandidateData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadCandidateData, sessionKey]);

  function backendError(err: unknown, fallback: string): string {
    if (err instanceof ApiClientError && err.code === "SERVICE_UNREACHABLE") {
      return "We couldn't reach the HireOS backend, so nothing was saved. Make sure the backend is running and try again.";
    }
    return err instanceof ApiClientError ? err.message : fallback;
  }

  async function handleSaveAnalysis() {
    if (!result || !result.is_valid_resume || !lastAnalysisMeta) return;
    if (!saveConsent) {
      setError("Please tick the consent box before saving this analysis.");
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await candidateApi.saveAnalysis({
        resumeFilename: lastAnalysisMeta.resumeFilename,
        resumeText: result.resume_text ?? lastAnalysisMeta.resumeText,
        targetRole: lastAnalysisMeta.targetRole,
        jobDescription: lastAnalysisMeta.jobDescription,
        resumeHealthScore: result.resume_health_score,
        jobFitScore: result.job_fit_score,
        analysis: result,
        consent: true,
      });
      setSavedAnalyses((prev) => [res.analysis, ...prev]);
      setSaveConsent(false);
      setNotice("Analysis saved. You can delete it any time below.");
    } catch (err) {
      setError(backendError(err, "Failed to save this analysis."));
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteAnalysis(analysisId: string) {
    if (!window.confirm("Delete this saved analysis? This cannot be undone.")) {
      return;
    }
    setError(null);
    try {
      await candidateApi.deleteAnalysis(analysisId);
      setSavedAnalyses((prev) => prev.filter((a) => a.id !== analysisId));
      setNotice("Saved analysis deleted.");
    } catch (err) {
      setError(backendError(err, "Failed to delete this analysis."));
    }
  }

  async function handleApply(job: Job) {
    setNotice(null);
    if (!result || !result.is_valid_resume || !lastAnalysisMeta) {
      setError(
        "Analyse your resume first (top of this page), then apply — your latest analysis and resume are sent with the application.",
      );
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    if (!applyConsent) {
      setError("Please tick the consent box before applying.");
      return;
    }
    setApplyingJobId(job.id);
    setError(null);
    try {
      const res = await candidateApi.createApplication({
        jobId: job.id,
        resumeFilename: lastAnalysisMeta.resumeFilename,
        resumeText: result.resume_text ?? lastAnalysisMeta.resumeText,
        resumeHealthScore: result.resume_health_score,
        jobFitScore: result.job_fit_score,
        analysis: result,
        consent: true,
      });
      setApplications((prev) => [
        {
          ...res.application,
          job_title: res.application.job_title ?? job.title,
          company_name: res.application.company_name ?? job.company_name,
        },
        ...prev,
      ]);
      setNotice(
        `Application submitted for ${job.title}. Track its stage under "My applications" below.`,
      );
    } catch (err) {
      setError(backendError(err, "Failed to submit your application."));
    } finally {
      setApplyingJobId(null);
    }
  }

  async function handleWithdraw(application: CandidateApplication) {
    if (
      !window.confirm(
        `Withdraw and delete your application for ${application.job_title ?? "this role"}? This cannot be undone.`,
      )
    ) {
      return;
    }
    setError(null);
    try {
      await candidateApi.deleteApplication(application.id);
      setApplications((prev) => prev.filter((a) => a.id !== application.id));
      setNotice("Application withdrawn and deleted.");
    } catch (err) {
      setError(backendError(err, "Failed to withdraw this application."));
    }
  }

  async function handleDeleteMyData() {
    if (
      !window.confirm(
        "Delete all your saved analyses and applications from HireOS? This cannot be undone.",
      )
    ) {
      return;
    }
    setDeletingData(true);
    setError(null);
    setNotice(null);
    try {
      await candidateApi.deleteMyData();
      setSavedAnalyses([]);
      setApplications([]);
      clearHistory();
      setNotice("All your saved analyses and applications have been deleted.");
    } catch (err) {
      setError(backendError(err, "Failed to delete your data."));
    } finally {
      setDeletingData(false);
    }
  }

  async function handleAnalyse(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    if (!usePastedText && !file) {
      setError(
        "Upload your resume (.pdf or .docx) or switch to pasted resume text.",
      );
      return;
    }
    if (usePastedText && resumeText.trim().length < 40) {
      setError("Pasted resume text must be at least 40 characters.");
      return;
    }
    if (jobDescription.trim() && jobDescription.trim().length < 20) {
      setError(
        "That job description is too short to score against — add more detail or clear it to get a resume-health-only score.",
      );
      return;
    }

    setSubmitting(true);
    try {
      const formData = new FormData();
      if (usePastedText) {
        formData.append("resume_text", resumeText.trim());
      } else if (file) {
        formData.append("file", file);
      }
      if (jobTitle.trim()) formData.append("job_title", jobTitle.trim());
      if (jobDescription.trim()) {
        formData.append("job_description", jobDescription.trim());
      }

      const data = await aiApi.analyzeCandidate(formData);
      setResult(data);
      setSaveConsent(false);
      setLastAnalysisMeta({
        resumeFilename: usePastedText
          ? "pasted-resume.txt"
          : (file?.name ?? "resume"),
        resumeText: usePastedText ? resumeText.trim() : undefined,
        targetRole: jobTitle.trim() || undefined,
        jobDescription: jobDescription.trim() || undefined,
      });
      if (data.is_valid_resume) {
        recordHistory(data);
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "SERVICE_UNREACHABLE") {
        setError(
          "We couldn't reach the HireOS AI service, so your resume wasn't analysed. " +
            "If you're running HireOS locally, make sure the local servers are running " +
            "(especially the AI service) and that NEXT_PUBLIC_AI_API_URL points at it, then try again.",
        );
      } else if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError("Resume analysis failed. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  const jobFitAssessed = result !== null && result.job_fit_score !== null;

  return (
    <AppShell
      requiredRole="candidate"
      title="My Resume ATS Score"
      subtitle="Check your resume health on its own, or add a job description to see how well you fit that role."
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

      {notice && (
        <div
          role="status"
          className="mb-5 flex items-start gap-2.5 rounded-[8px] border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-3 text-[13px] text-[#059669]"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}
      {dataError && (
        <div
          role="alert"
          className="mb-5 flex items-start gap-2.5 rounded-[8px] border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-[13px] text-[#D97706]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{dataError}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Pane: Inputs + local history */}
        <section className="lg:col-span-5 space-y-5">
          <form
            onSubmit={handleAnalyse}
            className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-[#E5E7EB] pb-3">
              <h2 className="text-[15px] font-semibold text-[#111827]">
                Your Resume
              </h2>
              <Badge tone="neutral">Max 10 MB</Badge>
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
                  {usePastedText
                    ? "Switch to PDF/DOCX upload"
                    : "Paste resume text instead"}
                </button>
              </div>

              {usePastedText ? (
                <textarea
                  id={resumeTextId}
                  rows={8}
                  aria-label="Paste your resume text"
                  placeholder="Paste your plain resume text here..."
                  value={resumeText}
                  onChange={(e) => setResumeText(e.target.value)}
                  className="w-full rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-[13px] leading-[20px] text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#2563EB] focus:outline-none"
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
                htmlFor={titleInputId}
                className="block text-[13px] font-medium text-[#111827] mb-1.5"
              >
                Target role{" "}
                <span className="font-normal text-[#9CA3AF]">(optional)</span>
              </label>
              <input
                id={titleInputId}
                type="text"
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
                placeholder="e.g. Frontend Engineer"
                className="w-full rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-[14px] text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#2563EB] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor={jdInputId}
                className="block text-[13px] font-medium text-[#111827] mb-1.5"
              >
                Job description{" "}
                <span className="font-normal text-[#9CA3AF]">
                  (optional — needed for a job-fit score)
                </span>
              </label>
              <textarea
                id={jdInputId}
                rows={5}
                value={jobDescription}
                onChange={(e) => setJobDescription(e.target.value)}
                placeholder="Paste the job description you're applying to..."
                className="w-full rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-[14px] leading-[22px] text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#2563EB] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="flex w-full items-center justify-center gap-2 rounded-[6px] bg-[#18181B] px-4 py-2.5 text-[14px] font-medium text-[#FFFFFF] hover:bg-[#27272A] disabled:opacity-50 transition-colors"
            >
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              <span>{submitting ? "Analysing your resume..." : "Analyse my resume"}</span>
            </button>
            <p className="text-[12px] leading-[18px] text-[#9CA3AF]">
              Analysing does not save anything. Your resume is only stored if
              you tick the consent box and choose “Save analysis”, or when you
              apply to a job.
            </p>
          </form>

          {/* Local-only score history */}
          <div className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-[15px] font-semibold text-[#111827]">
                <History className="h-4 w-4 text-[#4B5563]" aria-hidden="true" />
                Recent scores
              </h2>
              {history.length > 0 && (
                <button
                  type="button"
                  onClick={clearHistory}
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-[#4B5563] hover:text-[#DC2626]"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Clear history</span>
                </button>
              )}
            </div>

            {history.length === 0 ? (
              <p className="mt-2 text-[13px] leading-[20px] text-[#4B5563]">
                No scores yet. Run an analysis and your recent scores will show
                up here so you can track improvement.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-[#E5E7EB]">
                {history.map((entry, idx) => (
                  <li
                    key={`${entry.date}-${idx}`}
                    className="flex items-center justify-between gap-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-medium text-[#111827]">
                        {entry.targetRole}
                      </p>
                      <p className="text-[12px] text-[#9CA3AF]">
                        {new Date(entry.date).toLocaleString(undefined, {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Badge tone="neutral" mono>
                        Health {entry.resumeHealthScore}
                      </Badge>
                      <Badge
                        tone={entry.jobFitScore === null ? "neutral" : "interactive"}
                        mono
                      >
                        {entry.jobFitScore === null
                          ? "Fit —"
                          : `Fit ${entry.jobFitScore}`}
                      </Badge>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <p className="mt-3 text-[12px] leading-[18px] text-[#9CA3AF]">
              Stored only in this browser: date, target role and scores. Your
              resume text is never saved here.
            </p>
          </div>
        </section>

        {/* Right Pane: Results */}
        <section className="lg:col-span-7" aria-live="polite">
          {!result ? (
            <div className="flex h-full min-h-[420px] flex-col items-center justify-center rounded-[8px] border border-[#E5E7EB] bg-[#F9FAFB] p-8 text-center">
              <FileCheck2 className="h-7 w-7 text-[#9CA3AF]" aria-hidden="true" />
              <h2 className="mt-3 text-[16px] font-semibold text-[#111827]">
                Two scores, clearly separated
              </h2>
              <p className="mt-1.5 max-w-md text-[13px] leading-[20px] text-[#4B5563]">
                <strong className="font-medium text-[#111827]">Resume Health</strong>{" "}
                rates how well your resume itself is written and parsed by ATS
                systems.{" "}
                <strong className="font-medium text-[#111827]">Job Fit</strong>{" "}
                rates how well it matches a specific job description — add one
                on the left to unlock it.
              </p>
            </div>
          ) : !result.is_valid_resume ? (
            <div className="space-y-5">
              <div className="rounded-[8px] border border-[#FDE68A] bg-[#FFFBEB] p-5">
                <div className="flex items-start gap-2.5">
                  <AlertCircle
                    className="mt-0.5 h-5 w-5 shrink-0 text-[#D97706]"
                    aria-hidden="true"
                  />
                  <div>
                    <h2 className="text-[16px] font-semibold text-[#111827]">
                      This doesn&apos;t look like a resume
                    </h2>
                    <p className="mt-1 text-[13px] leading-[20px] text-[#4B5563]">
                      {result.rejection_reason ??
                        "We couldn't recognise resume content in what you provided, so no score was calculated."}
                    </p>
                    <p className="mt-2 text-[13px] leading-[20px] text-[#4B5563]">
                      Upload your actual resume (PDF or DOCX), or paste its full
                      text, and analyse again.
                    </p>
                  </div>
                </div>
                {result.summary && (
                  <p className="mt-4 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] p-3 text-[13px] leading-[20px] text-[#4B5563]">
                    {result.summary}
                  </p>
                )}
                {result.warnings.length > 0 && (
                  <ul className="mt-3 space-y-1 text-[12px] text-[#D97706]">
                    {result.warnings.map((warning, idx) => (
                      <li key={idx}>{warning}</li>
                    ))}
                  </ul>
                )}
              </div>

              {result.suggestions.length > 0 && (
                <div className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-5">
                  <h2 className="flex items-center gap-2 text-[15px] font-semibold text-[#111827] mb-3">
                    <Lightbulb className="h-4 w-4 text-[#D97706]" aria-hidden="true" />
                    What to fix first
                  </h2>
                  <SuggestionsList suggestions={result.suggestions} />
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-5">
              {/* Header + summary */}
              <div className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <h2 className="text-[18px] font-semibold text-[#111827]">
                      {result.candidate_name?.trim() || "Your resume"}
                    </h2>
                    <p className="text-[13px] text-[#4B5563]">
                      {result.target_role || result.role_title}
                      {result.candidate_email ? ` · ${result.candidate_email}` : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {result.total_years_experience > 0 && (
                      <Badge tone="neutral">
                        {result.total_years_experience} yrs experience
                      </Badge>
                    )}
                    <Badge tone="neutral" mono>
                      {result.llm_provider_used}
                    </Badge>
                    {result.scoring_version && (
                      <Badge tone="neutral" mono>
                        scoring {result.scoring_version}
                      </Badge>
                    )}
                  </div>
                </div>

                {result.summary && (
                  <p className="mt-4 rounded-[6px] border border-[#E5E7EB] bg-[#F9FAFB] p-3 text-[13px] leading-[20px] text-[#4B5563]">
                    {result.summary}
                  </p>
                )}

                {result.warnings.length > 0 && (
                  <div className="mt-3 rounded-[6px] border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2">
                    <ul className="space-y-1 text-[12px] text-[#D97706]">
                      {result.warnings.map((warning, idx) => (
                        <li key={idx}>{warning}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {/* Resume Health vs Job Fit */}
              <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
                <div className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-5">
                  <h2 className="text-[15px] font-semibold text-[#111827] mb-3">
                    Resume Health
                  </h2>
                  <ScoreGauge
                    score={result.resume_health_score}
                    status={scoreStatus(result.resume_health_score)}
                    label="Resume Health Score"
                    description="How well your resume itself is written, structured and parsed by ATS systems — independent of any one job."
                    showAutoShortlistBadge={false}
                  />
                  <div className="mt-4 border-t border-[#E5E7EB] pt-4">
                    <BreakdownList entries={result.score_breakdown.resume_health} />
                  </div>
                </div>

                <div className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-5">
                  <h2 className="text-[15px] font-semibold text-[#111827] mb-3">
                    Job Fit
                  </h2>
                  {jobFitAssessed ? (
                    <>
                      <ScoreGauge
                        score={result.job_fit_score ?? 0}
                        status={scoreStatus(result.job_fit_score ?? 0)}
                        label="Job Fit Score"
                        description="How well your resume matches the job description you provided."
                        showAutoShortlistBadge={false}
                      />
                      <div className="mt-4 border-t border-[#E5E7EB] pt-4">
                        {result.score_breakdown.job_fit ? (
                          <BreakdownList entries={result.score_breakdown.job_fit} />
                        ) : (
                          <p className="text-[13px] text-[#9CA3AF]">
                            No breakdown was returned for this score.
                          </p>
                        )}
                      </div>
                    </>
                  ) : (
                    <div className="flex h-full min-h-[220px] flex-col items-center justify-center rounded-[8px] border border-dashed border-[#D1D5DB] bg-[#F9FAFB] p-6 text-center">
                      <Briefcase className="h-6 w-6 text-[#9CA3AF]" aria-hidden="true" />
                      <p className="mt-2 text-[14px] font-medium text-[#111827]">
                        No job-fit score yet
                      </p>
                      <p className="mt-1 max-w-xs text-[13px] leading-[20px] text-[#4B5563]">
                        Job fit compares your resume against a specific role.
                        Paste a job description on the left and analyse again to
                        see matched and missing skills for that job.
                      </p>
                    </div>
                  )}
                </div>
              </div>

              {/* Skills vs JD (when assessed) + ATS formatting checks */}
              <div className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-5">
                <h2 className="text-[15px] font-semibold text-[#111827] mb-3">
                  {jobFitAssessed
                    ? "Skill Match & ATS Formatting"
                    : "ATS Formatting"}
                </h2>
                {!jobFitAssessed && (
                  <p className="mb-3 text-[13px] text-[#4B5563]">
                    Skill matching needs a job description — add one and
                    re-analyse to see matched, partial and missing skills.
                  </p>
                )}
                <SkillGapMatrix
                  matched={result.matched_skills}
                  partial={result.partial_skills}
                  missing={result.missing_skills}
                  formattingChecks={result.ats_formatting_checks}
                  showSkills={jobFitAssessed}
                />
              </div>

              {/* Parsed skills & experience */}
              {(result.parsed_skills.length > 0 ||
                result.experience_highlights.length > 0) && (
                <div className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-5">
                  <h2 className="text-[15px] font-semibold text-[#111827] mb-3">
                    What we found in your resume
                  </h2>
                  {result.parsed_skills.length > 0 && (
                    <>
                      <h3 className="text-[13px] font-semibold text-[#111827] mb-2">
                        Skills detected ({result.parsed_skills.length})
                      </h3>
                      <div className="flex flex-wrap gap-1.5">
                        {result.parsed_skills.map((skill) => (
                          <Badge key={skill} tone="interactive">
                            {skill}
                          </Badge>
                        ))}
                      </div>
                    </>
                  )}
                  {result.experience_highlights.length > 0 && (
                    <>
                      <h3 className="mt-4 text-[13px] font-semibold text-[#111827] mb-2">
                        Experience highlights
                        {result.total_years_experience > 0
                          ? ` · ${result.total_years_experience} years total`
                          : ""}
                      </h3>
                      <ul className="space-y-1.5 text-[13px] leading-[20px] text-[#4B5563]">
                        {result.experience_highlights.map((highlight, idx) => (
                          <li key={idx} className="flex items-start gap-2">
                            <CheckCircle2
                              className="mt-0.5 h-4 w-4 shrink-0 text-[#059669]"
                              aria-hidden="true"
                            />
                            <span>{highlight}</span>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              )}

              {/* Strengths & gaps */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-4">
                  <h3 className="text-[14px] font-semibold text-[#111827] mb-2">
                    Strengths
                  </h3>
                  {result.strengths.length > 0 ? (
                    <ul className="space-y-1.5 text-[13px] leading-[20px] text-[#4B5563] list-disc pl-4">
                      {result.strengths.map((strength, idx) => (
                        <li key={idx}>{strength}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-[13px] text-[#9CA3AF]">
                      None highlighted this time.
                    </p>
                  )}
                </div>
                <div className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-4">
                  <h3 className="text-[14px] font-semibold text-[#111827] mb-2">
                    Gaps to close
                  </h3>
                  {result.gaps.length > 0 ? (
                    <ul className="space-y-1.5 text-[13px] leading-[20px] text-[#4B5563] list-disc pl-4">
                      {result.gaps.map((gap, idx) => (
                        <li key={idx}>{gap}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-[13px] text-[#059669]">
                      No significant gaps identified.
                    </p>
                  )}
                </div>
              </div>

              {/* Prioritised suggestions */}
              <div className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-5">
                <h2 className="flex items-center gap-2 text-[15px] font-semibold text-[#111827] mb-3">
                  <Lightbulb className="h-4 w-4 text-[#D97706]" aria-hidden="true" />
                  Improve your score
                </h2>
                <SuggestionsList suggestions={result.suggestions} />
              </div>

              {/* Matched skill evidence */}
              {result.matched_skill_evidence &&
                result.matched_skill_evidence.length > 0 && (
                  <div className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-5">
                    <h2 className="text-[15px] font-semibold text-[#111827] mb-1">
                      Matched skill evidence
                    </h2>
                    <p className="mb-3 text-[13px] text-[#4B5563]">
                      Where each matched skill was found in your resume.
                    </p>
                    <ul className="space-y-2.5">
                      {result.matched_skill_evidence.map((item, idx) => (
                        <li
                          key={`${item.skill}-${idx}`}
                          className="rounded-[6px] border border-[#E5E7EB] bg-[#F9FAFB] p-3.5"
                        >
                          <Badge tone="success">{item.skill}</Badge>
                          <p className="mt-1.5 text-[13px] leading-[20px] text-[#4B5563]">
                            {item.evidence}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

              {/* Save analysis (consent-gated) */}
              <div className="rounded-[8px] border border-[#E5E7EB] bg-[#F9FAFB] p-5">
                <h2 className="text-[15px] font-semibold text-[#111827]">
                  Save this analysis
                </h2>
                <p className="mt-1 text-[13px] leading-[20px] text-[#4B5563]">
                  Nothing has been saved yet. Saving stores this analysis on
                  your account so you can revisit it below.
                </p>
                <label className="mt-3 flex cursor-pointer items-start gap-2.5 text-[13px] leading-[20px] text-[#4B5563]">
                  <input
                    type="checkbox"
                    checked={saveConsent}
                    onChange={(e) => setSaveConsent(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[#18181B]"
                  />
                  <span>{CONSENT_SAVE_TEXT}</span>
                </label>
                <button
                  type="button"
                  disabled={saving || !saveConsent}
                  onClick={() => void handleSaveAnalysis()}
                  className="mt-3 inline-flex items-center gap-2 rounded-[6px] bg-[#18181B] px-4 py-2 text-[13px] font-medium text-[#FFFFFF] hover:bg-[#27272A] disabled:opacity-50"
                >
                  <span>{saving ? "Saving..." : "Save analysis"}</span>
                </button>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Browse open jobs + apply with latest analysis */}
      <section aria-label="Open jobs" className="mt-8">
        <h2 className="text-[18px] leading-[26px] font-semibold tracking-[-0.015em] text-[#111827]">
          Open jobs
        </h2>
        <p className="mt-1 text-[13px] leading-[20px] text-[#4B5563]">
          {result && result.is_valid_resume
            ? `Applying sends your latest analysis (Resume Health ${Math.round(result.resume_health_score)}${
                result.job_fit_score === null
                  ? ", no job-fit score — analyse with a job description first for one"
                  : `, Job Fit ${Math.round(result.job_fit_score)}`
              }) and resume to the recruiter.`
            : "Analyse your resume above first — applying sends your latest analysis and resume to the recruiter."}
        </p>
        <label className="mt-3 flex max-w-2xl cursor-pointer items-start gap-2.5 text-[13px] leading-[20px] text-[#4B5563]">
          <input
            type="checkbox"
            checked={applyConsent}
            onChange={(e) => setApplyConsent(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-[#18181B]"
          />
          <span>{CONSENT_APPLY_TEXT}</span>
        </label>

        {jobs.length === 0 ? (
          <div className="mt-4 rounded-[8px] border border-[#E5E7EB] bg-[#F9FAFB] p-6 text-center text-[14px] text-[#4B5563]">
            No active job roles right now. Check back soon.
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {jobs.map((job) => {
              const alreadyApplied = applications.some(
                (a) => a.job_id === job.id && a.stage !== "Withdrawn",
              );
              return (
                <article
                  key={job.id}
                  className="flex flex-col justify-between rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-4"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-[15px] leading-[22px] font-semibold tracking-[-0.01em] text-[#111827]">
                        {job.title}
                      </h3>
                      <Badge tone="success">{job.status}</Badge>
                    </div>
                    <p className="mt-1 flex items-center gap-1 text-[12px] text-[#4B5563]">
                      <Building2 className="h-3.5 w-3.5 text-[#9CA3AF]" aria-hidden="true" />
                      <span>
                        {job.company_name ? `${job.company_name} · ` : ""}
                        {job.department} · {job.location}
                      </span>
                    </p>
                    <p className="mt-2.5 line-clamp-3 text-[13px] leading-[20px] text-[#4B5563]">
                      {job.description}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {(job.required_skills ?? []).slice(0, 5).map((skill) => (
                        <Badge key={skill} tone="neutral">
                          {skill}
                        </Badge>
                      ))}
                    </div>
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2 border-t border-[#E5E7EB] pt-3">
                    <button
                      type="button"
                      disabled={applyingJobId === job.id || alreadyApplied}
                      onClick={() => void handleApply(job)}
                      className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#18181B] px-3.5 py-2 text-[13px] font-medium text-[#FFFFFF] hover:bg-[#27272A] disabled:opacity-50"
                    >
                      <span>
                        {alreadyApplied
                          ? "Applied"
                          : applyingJobId === job.id
                            ? "Applying..."
                            : "Apply with my latest analysis"}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setJobTitle(job.title);
                        setJobDescription(job.description);
                        window.scrollTo({ top: 0, behavior: "smooth" });
                        setNotice(
                          `Job description for ${job.title} loaded above — analyse again to get a job-fit score for this role before applying.`,
                        );
                      }}
                      className="inline-flex items-center rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-[13px] font-medium text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111827]"
                    >
                      Score me for this job first
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* My applications + saved analyses */}
      <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section
          aria-label="My applications"
          className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-5"
        >
          <h2 className="text-[15px] font-semibold text-[#111827]">
            My applications
          </h2>
          {applications.length === 0 ? (
            <p className="mt-2 text-[13px] leading-[20px] text-[#4B5563]">
              You haven&apos;t applied to any roles yet. Analyse your resume,
              then apply to an open job above.
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-[#E5E7EB]">
              {applications.map((application) => (
                <li key={application.id} className="py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-[14px] font-medium text-[#111827]">
                        {application.job_title ?? "Role"}
                      </p>
                      <p className="text-[12px] text-[#9CA3AF]">
                        {application.company_name
                          ? `${application.company_name} · `
                          : ""}
                        {formatDate(application.created_at)}
                      </p>
                    </div>
                    <Badge tone={stageTone(application.stage)}>
                      {application.stage}
                    </Badge>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    {application.resume_health_score != null && (
                      <Badge tone="neutral" mono>
                        Health {Math.round(application.resume_health_score)}
                      </Badge>
                    )}
                    <Badge
                      tone={
                        application.job_fit_score == null
                          ? "neutral"
                          : "interactive"
                      }
                      mono
                    >
                      {application.job_fit_score == null
                        ? "Fit —"
                        : `Fit ${Math.round(application.job_fit_score)}`}
                    </Badge>
                    <button
                      type="button"
                      onClick={() => void handleWithdraw(application)}
                      className="ml-auto inline-flex items-center gap-1 text-[12px] font-medium text-[#4B5563] hover:text-[#DC2626]"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Withdraw / delete</span>
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section
          aria-label="Saved analyses"
          className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-5"
        >
          <h2 className="text-[15px] font-semibold text-[#111827]">
            Saved analyses
          </h2>
          {savedAnalyses.length === 0 ? (
            <p className="mt-2 text-[13px] leading-[20px] text-[#4B5563]">
              No saved analyses. Run an analysis and save it with your consent
              to see it here.
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-[#E5E7EB]">
              {savedAnalyses.map((analysis) => (
                <li key={analysis.id} className="py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-[14px] font-medium text-[#111827]">
                        {analysis.target_role?.trim() ||
                          analysis.resume_filename ||
                          "Resume analysis"}
                      </p>
                      <p className="text-[12px] text-[#9CA3AF]">
                        {analysis.resume_filename
                          ? `${analysis.resume_filename} · `
                          : ""}
                        {formatDate(analysis.created_at)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteAnalysis(analysis.id)}
                      className="inline-flex items-center gap-1 text-[12px] font-medium text-[#4B5563] hover:text-[#DC2626]"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Delete</span>
                    </button>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {analysis.resume_health_score != null && (
                      <Badge tone="neutral" mono>
                        Health {Math.round(analysis.resume_health_score)}
                      </Badge>
                    )}
                    <Badge
                      tone={
                        analysis.job_fit_score == null
                          ? "neutral"
                          : "interactive"
                      }
                      mono
                    >
                      {analysis.job_fit_score == null
                        ? "Fit —"
                        : `Fit ${Math.round(analysis.job_fit_score)}`}
                    </Badge>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Privacy / delete my data */}
      <section
        aria-label="Your data and privacy"
        className="mt-6 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2]/50 p-5"
      >
        <h2 className="text-[15px] font-semibold text-[#111827]">
          Your data &amp; privacy
        </h2>
        <p className="mt-1 max-w-2xl text-[13px] leading-[20px] text-[#4B5563]">
          Analysing a resume never saves it. Data is only stored when you
          consent to save an analysis or apply to a job. You can delete
          everything HireOS holds for you — all saved analyses and
          applications — at any time.
        </p>
        <button
          type="button"
          disabled={deletingData}
          onClick={() => void handleDeleteMyData()}
          className="mt-3 inline-flex items-center gap-1.5 rounded-[6px] border border-[#FECACA] bg-[#FFFFFF] px-3.5 py-2 text-[13px] font-medium text-[#DC2626] hover:bg-[#FEF2F2] disabled:opacity-50"
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{deletingData ? "Deleting..." : "Delete all my data"}</span>
        </button>
      </section>
    </AppShell>
  );
}
