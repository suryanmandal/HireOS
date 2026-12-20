"use client";

import React, { useEffect, useId, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  AlertCircle,
  ArrowLeftRight,
  Briefcase,
  Building2,
  CheckCircle2,
  LogIn,
  MapPin,
  Send,
  ShieldCheck,
} from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { Badge } from "@/components/ui/Badge";
import { ResumeUploader } from "@/components/ats/ResumeUploader";
import {
  aiApi,
  ApiClientError,
  candidateApi,
  getStoredToken,
  publicApi,
} from "@/lib/api";
import { ROLE_LABEL, type CandidateAnalyzeResponse, type Job } from "@/lib/types";

const CONSENT_TEXT =
  "I consent to HireOS analysing my resume for this role and sharing my resume, scores and analysis with the recruiter, and storing my application so I can track its stage. I can withdraw/delete it at any time from the candidate page.";

export default function PublicApplyPage() {
  const params = useParams<{ jobId: string }>();
  const jobId = params?.jobId ?? "";
  const { user, loading: authLoading, enterGuestMode } = useAuth();

  const [job, setJob] = useState<Job | null>(null);
  const [jobLoading, setJobLoading] = useState(true);
  const [jobError, setJobError] = useState<string | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [resumeText, setResumeText] = useState("");
  const [usePastedText, setUsePastedText] = useState(false);
  const [coverNote, setCoverNote] = useState("");
  const [consent, setConsent] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [submitStage, setSubmitStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rejection, setRejection] = useState<string | null>(null);
  const [success, setSuccess] = useState<CandidateAnalyzeResponse | null>(null);
  const [switching, setSwitching] = useState(false);

  const resumeTextId = useId();
  const coverNoteId = useId();

  useEffect(() => {
    if (!jobId) return;
    let cancelled = false;
    publicApi
      .getJob(jobId)
      .then((res) => {
        if (!cancelled) setJob(res.job);
      })
      .catch((err) => {
        if (cancelled) return;
        setJobError(
          err instanceof ApiClientError && err.status === 404
            ? "This job posting could not be found. It may have been closed or the link is incorrect."
            : err instanceof ApiClientError
              ? err.message
              : "Unable to load this job posting.",
        );
      })
      .finally(() => {
        if (!cancelled) setJobLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [jobId]);

  // No session at all: enter as a guest candidate so the AI analysis and
  // application calls have a token. A signed-in non-candidate is NOT
  // switched silently — they get an explanation below instead.
  useEffect(() => {
    if (authLoading || user) return;
    void enterGuestMode("candidate");
  }, [authLoading, user, enterGuestMode]);

  const isCandidate = user?.role === "candidate";
  const wrongRole = Boolean(user) && !isCandidate;

  async function handleSwitchToGuestCandidate() {
    setSwitching(true);
    setError(null);
    try {
      await enterGuestMode("candidate");
    } finally {
      setSwitching(false);
    }
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setRejection(null);

    if (!job) return;
    if (!consent) {
      setError("Please tick the consent box before applying.");
      return;
    }
    if (!usePastedText && !file) {
      setError("Upload your resume (.pdf or .docx) or switch to pasted resume text.");
      return;
    }
    if (usePastedText && resumeText.trim().length < 40) {
      setError("Pasted resume text must be at least 40 characters.");
      return;
    }

    setSubmitting(true);
    try {
      // Analysis requires an auth token; a guest-candidate token from the
      // Node API satisfies it. Local guest fallback has no token, so
      // (re)enter guest mode to obtain one before calling the AI service.
      if (!getStoredToken()) {
        setSubmitStage("Preparing your candidate session...");
        await enterGuestMode("candidate");
        if (!getStoredToken()) {
          throw new ApiClientError(503, {
            error:
              "We couldn't reach the HireOS backend to start a candidate session, so your application wasn't submitted. Please try again shortly.",
            code: "SERVICE_UNREACHABLE",
            retryable: true,
          });
        }
      }

      setSubmitStage("Analysing your resume against this job...");
      const formData = new FormData();
      if (usePastedText) {
        formData.append("resume_text", resumeText.trim());
      } else if (file) {
        formData.append("file", file);
      }
      formData.append("job_title", job.title);
      const requiredSkills = (job.required_skills ?? []).join(", ");
      formData.append(
        "job_description",
        requiredSkills
          ? `${job.description}\n\nRequired skills: ${requiredSkills}`
          : job.description,
      );

      const analysis = await aiApi.analyzeCandidate(formData);
      if (!analysis.is_valid_resume) {
        setRejection(
          analysis.rejection_reason ??
            "We couldn't recognise resume content in what you provided, so your application wasn't submitted. Upload your actual resume (PDF or DOCX), or paste its full text, and try again.",
        );
        return;
      }

      setSubmitStage("Submitting your application...");
      await candidateApi.createApplication({
        jobId: job.id,
        resumeFilename: usePastedText
          ? "pasted-resume.txt"
          : (file?.name ?? "resume"),
        resumeText:
          analysis.resume_text ??
          (usePastedText ? resumeText.trim() : undefined),
        resumeHealthScore: analysis.resume_health_score,
        jobFitScore: analysis.job_fit_score,
        analysis,
        coverNote: coverNote.trim() || undefined,
        consent: true,
      });
      setSuccess(analysis);
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "SERVICE_UNREACHABLE") {
        setError(
          "We couldn't reach a HireOS service, so your application wasn't submitted. Please try again shortly.",
        );
      } else {
        setError(
          err instanceof ApiClientError
            ? err.message
            : "Application failed. Please try again.",
        );
      }
    } finally {
      setSubmitting(false);
      setSubmitStage(null);
    }
  }

  return (
    <div className="min-h-screen bg-[#FFFFFF]">
      <header className="border-b border-[#E5E7EB] bg-[#F9FAFB] px-4 py-4 sm:px-8">
        <div className="mx-auto flex max-w-[880px] items-center justify-between gap-3">
          <Link href="/" className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-[6px] bg-[#18181B] text-[#FFFFFF]">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="text-[14px] font-semibold tracking-[-0.01em] text-[#111827]">
              HireOS
            </span>
          </Link>
          {user && (
            <span className="text-[12px] text-[#4B5563]">
              {user.isGuest
                ? `Guest ${ROLE_LABEL[user.role]}`
                : `${user.fullName} · ${ROLE_LABEL[user.role]}`}
            </span>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-[880px] px-4 py-8 sm:px-8">
        {jobLoading ? (
          <p className="text-[14px] text-[#4B5563]">Loading job posting...</p>
        ) : jobError || !job ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[14px] text-[#DC2626]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{jobError ?? "This job posting could not be found."}</span>
          </div>
        ) : success ? (
          <div className="rounded-[8px] border border-[#A7F3D0] bg-[#ECFDF5]/60 p-6">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-[#059669]" aria-hidden="true" />
              <div>
                <h1 className="text-[20px] font-semibold text-[#111827]">
                  Application submitted
                </h1>
                <p className="mt-1 text-[14px] leading-[22px] text-[#4B5563]">
                  Thanks for applying to <strong>{job.title}</strong>
                  {job.company_name ? ` at ${job.company_name}` : ""}. The
                  recruiter can now see your resume and scores in their
                  pipeline.
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <Badge tone="neutral" mono>
                    Resume Health {Math.round(success.resume_health_score)}/100
                  </Badge>
                  {success.job_fit_score !== null && (
                    <Badge tone="interactive" mono>
                      Job Fit {Math.round(success.job_fit_score)}/100
                    </Badge>
                  )}
                </div>
                {success.matched_skills.length > 0 && (
                  <div className="mt-4">
                    <p className="text-[13px] font-semibold text-[#111827]">
                      Matched skills
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {success.matched_skills.map((skill) => (
                        <Badge key={skill} tone="success">
                          {skill}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}
                <Link
                  href="/candidate"
                  className="mt-5 inline-flex items-center gap-1.5 rounded-[6px] bg-[#18181B] px-4 py-2 text-[13px] font-medium text-[#FFFFFF] hover:bg-[#27272A]"
                >
                  Track my application
                </Link>
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* Job summary */}
            <section className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h1 className="text-[24px] leading-[32px] font-semibold tracking-[-0.02em] text-[#111827]">
                    {job.title}
                  </h1>
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-[#4B5563]">
                    {job.company_name && (
                      <span className="inline-flex items-center gap-1">
                        <Building2 className="h-3.5 w-3.5 text-[#9CA3AF]" aria-hidden="true" />
                        {job.company_name}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1">
                      <Briefcase className="h-3.5 w-3.5 text-[#9CA3AF]" aria-hidden="true" />
                      {job.department}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5 text-[#9CA3AF]" aria-hidden="true" />
                      {job.location}
                    </span>
                    {job.min_years_experience > 0 && (
                      <span>{job.min_years_experience}+ years experience</span>
                    )}
                  </p>
                </div>
                <Badge tone={job.status === "active" ? "success" : "warning"}>
                  {job.status}
                </Badge>
              </div>
              <p className="mt-4 whitespace-pre-line text-[14px] leading-[22px] text-[#4B5563]">
                {job.description}
              </p>
              {(job.required_skills ?? []).length > 0 && (
                <div className="mt-4">
                  <h2 className="text-[13px] font-semibold text-[#111827]">
                    Required skills
                  </h2>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {job.required_skills.map((skill) => (
                      <Badge key={skill} tone="neutral">
                        {skill}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}
              {(job.nice_to_have_skills ?? []).length > 0 && (
                <div className="mt-3">
                  <h2 className="text-[13px] font-semibold text-[#111827]">
                    Nice to have
                  </h2>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {job.nice_to_have_skills.map((skill) => (
                      <Badge key={skill} tone="neutral">
                        {skill}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {job.status !== "active" ? (
              <div
                role="alert"
                className="mt-6 flex items-start gap-2.5 rounded-[8px] border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-[14px] text-[#D97706]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  This role is {job.status} and is not accepting applications
                  right now.
                </span>
              </div>
            ) : wrongRole && user ? (
              <section className="mt-6 rounded-[8px] border border-[#FDE68A] bg-[#FFFBEB] p-6">
                <h2 className="text-[16px] font-semibold text-[#111827]">
                  You&apos;re signed in as a {ROLE_LABEL[user.role]}
                </h2>
                <p className="mt-1.5 text-[14px] leading-[22px] text-[#4B5563]">
                  Applications need a candidate account.{" "}
                  {user.isGuest
                    ? "Switch to a guest candidate session to apply — no sign-up needed."
                    : "Sign in with a candidate account, or continue as a guest candidate (this replaces your current session in this browser)."}
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={switching}
                    onClick={() => void handleSwitchToGuestCandidate()}
                    className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#18181B] px-4 py-2 text-[13px] font-medium text-[#FFFFFF] hover:bg-[#27272A] disabled:opacity-50"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {switching
                        ? "Switching..."
                        : "Continue as guest candidate"}
                    </span>
                  </button>
                  {!user.isGuest && (
                    <Link
                      href="/login"
                      className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-4 py-2 text-[13px] font-medium text-[#111827] hover:bg-[#F3F4F6]"
                    >
                      <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Sign in as candidate</span>
                    </Link>
                  )}
                </div>
              </section>
            ) : (
              <form
                onSubmit={handleSubmit}
                className="mt-6 rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-6 space-y-4"
              >
                <div className="flex items-center justify-between border-b border-[#E5E7EB] pb-3">
                  <h2 className="text-[16px] font-semibold text-[#111827]">
                    Apply for this role
                  </h2>
                  <Badge tone="neutral">Max 10 MB</Badge>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[13px] text-[#DC2626]"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{error}</span>
                  </div>
                )}
                {rejection && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-[8px] border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-[13px] text-[#92400E]"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" aria-hidden="true" />
                    <span>
                      <strong className="font-semibold">
                        This doesn&apos;t look like a resume.
                      </strong>{" "}
                      {rejection}
                    </span>
                  </div>
                )}

                <div>
                  <div className="mb-2 flex items-center justify-between">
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
                    htmlFor={coverNoteId}
                    className="mb-1.5 block text-[13px] font-medium text-[#111827]"
                  >
                    Cover note{" "}
                    <span className="font-normal text-[#9CA3AF]">(optional)</span>
                  </label>
                  <textarea
                    id={coverNoteId}
                    rows={3}
                    value={coverNote}
                    onChange={(e) => setCoverNote(e.target.value)}
                    placeholder="A sentence or two on why you're a fit..."
                    className="w-full rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-[14px] leading-[22px] text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#2563EB] focus:outline-none"
                  />
                </div>

                <label className="flex cursor-pointer items-start gap-2.5 text-[13px] leading-[20px] text-[#4B5563]">
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(e) => setConsent(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[#18181B]"
                  />
                  <span>{CONSENT_TEXT}</span>
                </label>

                <button
                  type="submit"
                  disabled={submitting || authLoading || !isCandidate}
                  className="flex w-full items-center justify-center gap-2 rounded-[6px] bg-[#18181B] px-4 py-2.5 text-[14px] font-medium text-[#FFFFFF] hover:bg-[#27272A] disabled:opacity-50"
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {submitting
                      ? (submitStage ?? "Submitting...")
                      : authLoading || !isCandidate
                        ? "Preparing candidate session..."
                        : "Analyse & submit application"}
                  </span>
                </button>
                <p className="text-[12px] leading-[18px] text-[#9CA3AF]">
                  Your resume is analysed against this job description, then
                  submitted with its scores. Nothing is stored before you
                  submit with consent above.
                </p>
              </form>
            )}
          </>
        )}
      </main>
    </div>
  );
}
