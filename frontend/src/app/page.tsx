"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  BookOpen,
  Briefcase,
  CheckCircle2,
  FileCheck2,
  FileSearch,
  LogIn,
  LogOut,
  Pause,
  Play,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { Badge } from "@/components/ui/Badge";
import { ModalDialog } from "@/components/ui/ModalDialog";
import { ROLE_HOME, ROLE_LABEL, type UserRole } from "@/lib/types";

export default function HomePage() {
  const { user, loading, enterGuestMode, logout } = useAuth();
  const router = useRouter();
  const [roleModalOpen, setRoleModalOpen] = useState(false);
  const [enteringRole, setEnteringRole] = useState<UserRole | null>(null);
  const [videoPlaying, setVideoPlaying] = useState(true);
  const hasPromptedRef = useRef(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (loading || hasPromptedRef.current) return;
    hasPromptedRef.current = true;
    // Show role-selection CTA once on initial home visit unless signed into a real account
    if (!user || user.isGuest) {
      setRoleModalOpen(true);
    }
  }, [loading, user]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    if (prefersReducedMotion) {
      video.pause();
      setVideoPlaying(false);
    }
  }, []);

  function toggleHeroVideo() {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play();
      setVideoPlaying(true);
    } else {
      video.pause();
      setVideoPlaying(false);
    }
  }

  async function handleChooseRole(role: UserRole, targetPath?: string) {
    setEnteringRole(role);
    try {
      if (!user || user.isGuest) {
        await enterGuestMode(role);
      }
      setRoleModalOpen(false);
      router.push(targetPath ?? ROLE_HOME[role]);
    } finally {
      setEnteringRole(null);
    }
  }

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#111827]">
      {/* Top Navbar */}
      <header className="sticky top-0 z-20 border-b border-[#E5E7EB] bg-[#FFFFFF]">
        <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-4 px-4 py-3.5 sm:px-8">
          <div className="flex items-center gap-6">
            <Link href="/" className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-[6px] bg-[#18181B] text-[#FFFFFF]">
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              </span>
              <span className="text-[15px] font-semibold tracking-[-0.015em] text-[#111827]">
                HireOS
              </span>
            </Link>

            <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-1">
              <button
                type="button"
                onClick={() => void handleChooseRole("recruiter", "/dashboard")}
                className="rounded-[6px] px-3 py-1.5 text-[13px] font-medium text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111827] transition-colors"
              >
                Dashboard
              </button>
              <button
                type="button"
                onClick={() => void handleChooseRole("recruiter", "/screener")}
                className="rounded-[6px] px-3 py-1.5 text-[13px] font-medium text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111827] transition-colors"
              >
                ATS Screener
              </button>
              <button
                type="button"
                onClick={() => void handleChooseRole("candidate", "/candidate")}
                className="rounded-[6px] px-3 py-1.5 text-[13px] font-medium text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111827] transition-colors"
              >
                My Resume Score
              </button>
              <button
                type="button"
                onClick={() =>
                  void handleChooseRole(
                    user?.role === "recruiter" ? "recruiter" : "employee",
                    "/copilot",
                  )
                }
                className="rounded-[6px] px-3 py-1.5 text-[13px] font-medium text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111827] transition-colors"
              >
                HR Policy Copilot
              </button>
            </nav>
          </div>

          <div className="flex items-center gap-2.5">
            {!user || user.isGuest ? (
              <>
                <button
                  type="button"
                  onClick={() => setRoleModalOpen(true)}
                  className="hidden sm:inline-flex items-center gap-1.5 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-1.5 text-[13px] font-medium text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111827] transition-colors"
                >
                  Choose Role
                </button>
                <Link
                  href="/login"
                  className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#18181B] px-3.5 py-1.5 text-[13px] font-medium text-[#FFFFFF] hover:bg-[#27272A] transition-colors"
                >
                  <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sign in / Sign up</span>
                </Link>
              </>
            ) : (
              <>
                <Badge
                  tone={
                    user.role === "recruiter"
                      ? "interactive"
                      : user.role === "candidate"
                        ? "success"
                        : "neutral"
                  }
                >
                  {user.fullName} · {ROLE_LABEL[user.role]}
                </Badge>
                <Link
                  href={ROLE_HOME[user.role]}
                  className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#18181B] px-3.5 py-1.5 text-[13px] font-medium text-[#FFFFFF] hover:bg-[#27272A] transition-colors"
                >
                  <span>Open Workspace</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
                <button
                  type="button"
                  onClick={logout}
                  className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-1.5 text-[13px] font-medium text-[#4B5563] hover:bg-[#F3F4F6]"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sign out</span>
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      <main>
        {/* Full-Width 16:9 Looping Hero Section */}
        <section
          aria-label="Hero showcase"
          className="relative w-full overflow-hidden border-b border-[#E5E7EB] bg-[#FFFFFF] min-h-[480px] md:aspect-video md:max-h-[760px] flex items-center"
        >
          <video
            ref={videoRef}
            autoPlay
            muted
            loop
            playsInline
            preload="auto"
            width={1280}
            height={720}
            disablePictureInPicture
            aria-hidden="true"
            className="absolute inset-0 h-full w-full object-cover object-center"
          >
            <source src="/videos/hero-hireos.mp4" type="video/mp4" />
          </video>

          <div className="relative z-10 mx-auto w-full max-w-[1200px] px-4 py-16 sm:px-8">
            <div className="max-w-lg">
              <h1 className="text-[32px] leading-[40px] font-semibold tracking-[-0.025em] text-[#111827] sm:text-[40px] sm:leading-[48px]">
                Autonomous ATS &amp; HR Policy Copilot
              </h1>

              <p className="mt-2.5 text-[15px] leading-[22px] text-[#4B5563]">
                Screen resumes, check your own ATS score, and query HR policies in seconds.
              </p>

              <div className="mt-5 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={enteringRole !== null}
                  onClick={() => void handleChooseRole("recruiter", "/dashboard")}
                  className="inline-flex items-center gap-2 rounded-[6px] bg-[#18181B] px-4 py-2 text-[14px] font-medium text-[#FFFFFF] hover:bg-[#27272A] disabled:opacity-50 transition-colors"
                >
                  <Briefcase className="h-4 w-4" aria-hidden="true" />
                  <span>Enter as Recruiter</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  disabled={enteringRole !== null}
                  onClick={() => void handleChooseRole("candidate", "/candidate")}
                  className="inline-flex items-center gap-2 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-4 py-2 text-[14px] font-medium text-[#111827] hover:bg-[#F3F4F6] disabled:opacity-50 transition-colors"
                >
                  <FileCheck2 className="h-4 w-4 text-[#059669]" aria-hidden="true" />
                  <span>Enter as Candidate</span>
                </button>

                <button
                  type="button"
                  disabled={enteringRole !== null}
                  onClick={() => void handleChooseRole("employee", "/copilot")}
                  className="inline-flex items-center gap-2 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-4 py-2 text-[14px] font-medium text-[#111827] hover:bg-[#F3F4F6] disabled:opacity-50 transition-colors"
                >
                  <UserCheck className="h-4 w-4 text-[#4B5563]" aria-hidden="true" />
                  <span>Enter as Employee</span>
                </button>
              </div>
            </div>
          </div>

          {/* Accessible Playback Toggle */}
          <button
            type="button"
            onClick={toggleHeroVideo}
            aria-pressed={!videoPlaying}
            aria-label={
              videoPlaying
                ? "Pause background showcase video"
                : "Play background showcase video"
            }
            className="absolute bottom-4 right-4 z-10 inline-flex items-center gap-1.5 rounded-full border border-[#E5E7EB] bg-[#FFFFFF]/90 px-3 py-1.5 text-[12px] font-medium text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111827] transition-colors"
          >
            {videoPlaying ? (
              <>
                <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Pause video</span>
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Play video</span>
              </>
            )}
          </button>
        </section>

        {/* Dedicated Role Workspaces Grid */}
        <section
          aria-label="Workspace modules"
          className="mx-auto max-w-[1200px] px-4 py-14 sm:px-8 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3"
        >
          <article className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-[6px] border border-[#E5E7EB] bg-[#F9FAFB] text-[#111827]">
                  <FileSearch className="h-4 w-4" aria-hidden="true" />
                </span>
                <Badge tone="success">Recruiter Suite</Badge>
              </div>
              <h2 className="mt-4 text-[18px] font-semibold tracking-[-0.015em] text-[#111827]">
                Recruiter Dashboard & ATS Screener
              </h2>
              <p className="mt-2 text-[14px] leading-[22px] text-[#4B5563]">
                Upload candidate PDF/DOCX resumes against job descriptions to compute deterministic LangGraph fit scores, skill-gap matrices, 5 tailored interview questions, and automated shortlist invites.
              </p>
              <ul className="mt-4 space-y-1.5 text-[13px] text-[#4B5563]">
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#059669]" aria-hidden="true" />
                  <span>OpenAI primary with silent Gemini fallback</span>
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#059669]" aria-hidden="true" />
                  <span>Auto-shortlist triggers at fit ≥ 75 + CSV/JSON export</span>
                </li>
              </ul>
            </div>
            <div className="mt-6 flex flex-wrap gap-2.5 border-t border-[#E5E7EB] pt-4">
              <button
                type="button"
                onClick={() => void handleChooseRole("recruiter", "/dashboard")}
                className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#18181B] px-3.5 py-2 text-[13px] font-medium text-[#FFFFFF] hover:bg-[#27272A]"
              >
                <span>Open Dashboard</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => void handleChooseRole("recruiter", "/screener")}
                className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3.5 py-2 text-[13px] font-medium text-[#111827] hover:bg-[#F3F4F6]"
              >
                <span>Launch Screener</span>
              </button>
            </div>
          </article>

          <article className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-[6px] border border-[#E5E7EB] bg-[#F9FAFB] text-[#059669]">
                  <FileCheck2 className="h-4 w-4" aria-hidden="true" />
                </span>
                <Badge tone="success">Candidate Suite</Badge>
              </div>
              <h2 className="mt-4 text-[18px] font-semibold tracking-[-0.015em] text-[#111827]">
                Candidate Resume ATS Score
              </h2>
              <p className="mt-2 text-[14px] leading-[22px] text-[#4B5563]">
                Upload or paste your resume to get a Resume Health score on its own — then add a job description for a separate Job Fit score with matched and missing skills.
              </p>
              <ul className="mt-4 space-y-1.5 text-[13px] text-[#4B5563]">
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#059669]" aria-hidden="true" />
                  <span>Score breakdowns, formatting checks &amp; fixes by priority</span>
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#059669]" aria-hidden="true" />
                  <span>Recent scores kept locally to track improvement</span>
                </li>
              </ul>
            </div>
            <div className="mt-6 flex flex-wrap gap-2.5 border-t border-[#E5E7EB] pt-4">
              <button
                type="button"
                onClick={() => void handleChooseRole("candidate", "/candidate")}
                className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#18181B] px-3.5 py-2 text-[13px] font-medium text-[#FFFFFF] hover:bg-[#27272A]"
              >
                <span>Check My Resume Score</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </article>

          <article className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-[6px] border border-[#E5E7EB] bg-[#F9FAFB] text-[#111827]">
                  <BookOpen className="h-4 w-4" aria-hidden="true" />
                </span>
                <Badge tone="interactive">Employee & HR Copilot</Badge>
              </div>
              <h2 className="mt-4 text-[18px] font-semibold tracking-[-0.015em] text-[#111827]">
                RAG HR Policy Knowledge Copilot
              </h2>
              <p className="mt-2 text-[14px] leading-[22px] text-[#4B5563]">
                Query company leave policies, parental benefits, and onboarding handbooks stored in PostgreSQL <span className="font-mono text-[13px]">pgvector</span> with strict zero-hallucination page citations.
              </p>
              <ul className="mt-4 space-y-1.5 text-[13px] text-[#4B5563]">
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#059669]" aria-hidden="true" />
                  <span>Inline [Filename, Page X] verifiable citations</span>
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#059669]" aria-hidden="true" />
                  <span>Recruiters can index PDFs; Employees query safely</span>
                </li>
              </ul>
            </div>
            <div className="mt-6 flex flex-wrap gap-2.5 border-t border-[#E5E7EB] pt-4">
              <button
                type="button"
                onClick={() => void handleChooseRole("employee", "/copilot")}
                className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#18181B] px-3.5 py-2 text-[13px] font-medium text-[#FFFFFF] hover:bg-[#27272A]"
              >
                <span>Open HR Copilot</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </article>
        </section>
      </main>

      {/* Dismissible Role Selection CTA Modal — Cross (X) closes modal and keeps user on Home Page */}
      <ModalDialog
        open={roleModalOpen}
        onClose={() => setRoleModalOpen(false)}
        title="How will you use HireOS today?"
        subtitle="Select a workspace to jump right in — or close this prompt to explore the home page first."
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-3">
          <button
            type="button"
            disabled={enteringRole !== null}
            onClick={() => void handleChooseRole("recruiter", "/dashboard")}
            className="flex w-full items-start justify-between gap-4 rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-4 text-left hover:border-[#18181B] hover:bg-[#F9FAFB] transition-colors disabled:opacity-50"
          >
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] bg-[#18181B] text-[#FFFFFF]">
                <Briefcase className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <div className="text-[14px] font-semibold text-[#111827]">
                  I&apos;m a Recruiter
                </div>
                <p className="mt-0.5 text-[13px] leading-[18px] text-[#4B5563]">
                  Open the ATS Resume Screener, Recruiter Dashboard, and Policy Knowledge Base manager.
                </p>
              </div>
            </div>
            <ArrowRight className="mt-2 h-4 w-4 shrink-0 text-[#4B5563]" aria-hidden="true" />
          </button>

          <button
            type="button"
            disabled={enteringRole !== null}
            onClick={() => void handleChooseRole("candidate", "/candidate")}
            className="flex w-full items-start justify-between gap-4 rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-4 text-left hover:border-[#059669] hover:bg-[#F9FAFB] transition-colors disabled:opacity-50"
          >
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] border border-[#E5E7EB] bg-[#F9FAFB] text-[#059669]">
                <FileCheck2 className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <div className="text-[14px] font-semibold text-[#111827]">
                  I&apos;m a Candidate
                </div>
                <p className="mt-0.5 text-[13px] leading-[18px] text-[#4B5563]">
                  Check your Resume Health score, and add a job description for a Job Fit score with prioritised fixes.
                </p>
              </div>
            </div>
            <ArrowRight className="mt-2 h-4 w-4 shrink-0 text-[#4B5563]" aria-hidden="true" />
          </button>

          <button
            type="button"
            disabled={enteringRole !== null}
            onClick={() => void handleChooseRole("employee", "/copilot")}
            className="flex w-full items-start justify-between gap-4 rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-4 text-left hover:border-[#2563EB] hover:bg-[#F9FAFB] transition-colors disabled:opacity-50"
          >
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] border border-[#E5E7EB] bg-[#F9FAFB] text-[#2563EB]">
                <UserCheck className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <div className="text-[14px] font-semibold text-[#111827]">
                  I&apos;m an Employee
                </div>
                <p className="mt-0.5 text-[13px] leading-[18px] text-[#4B5563]">
                  Open the HR Policy RAG Copilot for instant citation-backed policy & onboarding answers.
                </p>
              </div>
            </div>
            <ArrowRight className="mt-2 h-4 w-4 shrink-0 text-[#4B5563]" aria-hidden="true" />
          </button>

          <div className="flex items-center justify-between border-t border-[#E5E7EB] pt-3 text-[12px] text-[#4B5563]">
            <span>Sign in is optional — explore freely.</span>
            <Link
              href="/login"
              onClick={() => setRoleModalOpen(false)}
              className="font-medium text-[#2563EB] hover:underline"
            >
              Sign in / Sign up →
            </Link>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
