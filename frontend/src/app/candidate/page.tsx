"use client";

import React, { useEffect, useId, useState } from "react";
import {
  AlertCircle,
  Briefcase,
  CheckCircle2,
  FileCheck2,
  History,
  Lightbulb,
  Sparkles,
  Trash2,
} from "lucide-react";
import { AppShell } from "@/components/ui/AppShell";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { ResumeUploader } from "@/components/ats/ResumeUploader";
import { ScoreGauge } from "@/components/ats/ScoreGauge";
import { SkillGapMatrix } from "@/components/ats/SkillGapMatrix";
import { aiApi, ApiClientError } from "@/lib/api";
import type {
  CandidateAnalyzeResponse,
  CandidateSuggestion,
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
  const [file, setFile] = useState<File | null>(null);
  const [resumeText, setResumeText] = useState("");
  const [usePastedText, setUsePastedText] = useState(false);
  const [jobTitle, setJobTitle] = useState("");
  const [jobDescription, setJobDescription] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CandidateAnalyzeResponse | null>(null);
  const [history, setHistory] = useState<ScoreHistoryEntry[]>([]);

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
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}
