"use client";

import React, { useCallback, useEffect, useId, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  BookOpenCheck,
  Briefcase,
  CheckCircle2,
  Copy,
  Download,
  FileCheck2,
  Mail,
  Plus,
  Send,
  Sparkles,
  Users,
} from "lucide-react";
import { AppShell } from "@/components/ui/AppShell";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { KpiCard } from "@/components/ui/KpiCard";
import { ModalDialog } from "@/components/ui/ModalDialog";
import { ApiClientError, companiesApi, pipelineApi } from "@/lib/api";
import type { Candidate, Company, DashboardMetrics, Job } from "@/lib/types";

const STATUS_TABS: Array<"All" | Candidate["status"]> = [
  "All",
  "Shortlisted",
  "Review",
  "Screened",
  "Rejected",
];

function statusTone(status: Candidate["status"]): BadgeTone {
  switch (status) {
    case "Shortlisted":
      return "success";
    case "Review":
      return "warning";
    case "Rejected":
      return "danger";
    default:
      return "interactive";
  }
}

function scoreTone(score: number): BadgeTone {
  if (score >= 75) return "success";
  if (score >= 55) return "warning";
  return "danger";
}

export default function DashboardPage() {
  const [metrics, setMetrics] = useState<DashboardMetrics>({
    activeRoles: 0,
    resumesScreened: 0,
    shortlistedCount: 0,
    indexedPolicies: 0,
    avgFitScore: 0,
  });
  const [jobs, setJobs] = useState<Job[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [copiedJobId, setCopiedJobId] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [statusFilter, setStatusFilter] = useState<"All" | Candidate["status"]>("All");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedCandidate, setSelectedCandidate] = useState<Candidate | null>(null);
  const [inviteSubject, setInviteSubject] = useState("");
  const [inviteBody, setInviteBody] = useState("");
  const [sendingInvite, setSendingInvite] = useState(false);
  const [exporting, setExporting] = useState<"csv" | "json" | null>(null);
  const [jobModalOpen, setJobModalOpen] = useState(false);

  // Create Job state
  const [jobTitle, setJobTitle] = useState("");
  const [jobDept, setJobDept] = useState("Engineering");
  const [jobLoc, setJobLoc] = useState("Remote");
  const [jobSkills, setJobSkills] = useState("Python, FastAPI, PostgreSQL, TypeScript");
  const [jobDesc, setJobDesc] = useState("");
  const [jobCompanyId, setJobCompanyId] = useState("");
  const [newCompanyName, setNewCompanyName] = useState("");
  const [creatingJob, setCreatingJob] = useState(false);
  const [jobError, setJobError] = useState<string | null>(null);

  const pipelineHeadingId = useId();

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [metricsData, jobsData, candidatesData] = await Promise.all([
        pipelineApi.getMetrics(),
        pipelineApi.listJobs(),
        pipelineApi.listCandidates(statusFilter),
      ]);
      setMetrics(metricsData);
      setJobs(jobsData.jobs);
      setCandidates(candidatesData.candidates);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to load pipeline metrics from backend-node.",
      );
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const loadCompanies = useCallback(async () => {
    try {
      const res = await companiesApi.list();
      setCompanies(res.companies);
    } catch {
      // Companies are optional for job creation; keep the modal usable.
    }
  }, []);

  useEffect(() => {
    void loadCompanies();
  }, [loadCompanies]);

  async function handleCopyApplyLink(job: Job) {
    const url = `${window.location.origin}/apply/${job.id}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedJobId(job.id);
      window.setTimeout(() => setCopiedJobId(null), 2000);
    } catch {
      setError(`Copy failed — public apply link: ${url}`);
    }
  }

  async function handleStatusUpdate(
    candidateId: string,
    nextStatus: Candidate["status"],
  ) {
    try {
      const res = await pipelineApi.updateCandidateStatus(candidateId, nextStatus);
      setCandidates((prev) =>
        prev.map((c) => (c.id === candidateId ? res.candidate : c)),
      );
      if (selectedCandidate?.id === candidateId) {
        setSelectedCandidate(res.candidate);
      }
      const latestMetrics = await pipelineApi.getMetrics();
      setMetrics(latestMetrics);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Failed to update status.",
      );
    }
  }

  function openCandidateModal(cand: Candidate) {
    setSelectedCandidate(cand);
    const highlights =
      cand.matched_skills?.slice(0, 3).join(", ") || "your technical background";
    setInviteSubject(
      cand.draft_invite_subject ??
        `Interview Invitation: ${cand.role_title} at HireOS`,
    );
    setInviteBody(
      cand.draft_invite_body ??
        `Hi ${cand.full_name},\n\nThank you for applying for the ${cand.role_title} role. Our team was impressed by your experience with ${highlights} (ATS fit: ${cand.fit_score}/100) and would love to invite you to an upcoming interview.\n\nPlease share two convenient time windows this week.\n\nBest regards,\nHireOS Recruiting Team`,
    );
  }

  async function handleSendInvite() {
    if (!selectedCandidate) return;
    setSendingInvite(true);
    setError(null);
    try {
      const res = await pipelineApi.sendShortlistInvite(selectedCandidate.id, {
        subject: inviteSubject,
        body: inviteBody,
        recipientEmail: selectedCandidate.email ?? undefined,
      });
      setCandidates((prev) =>
        prev.map((c) => (c.id === selectedCandidate.id ? res.candidate : c)),
      );
      setSelectedCandidate(res.candidate);
      const latestMetrics = await pipelineApi.getMetrics();
      setMetrics(latestMetrics);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Failed to trigger shortlist invite.",
      );
    } finally {
      setSendingInvite(false);
    }
  }

  async function handleExport(format: "csv" | "json") {
    setExporting(format);
    setError(null);
    try {
      await pipelineApi.downloadExport(format, statusFilter);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Export failed.",
      );
    } finally {
      setExporting(null);
    }
  }

  async function handleCreateJob(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setJobError(null);
    setCreatingJob(true);
    try {
      const parsedSkills = jobSkills
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      let companyId = jobCompanyId || undefined;
      if (jobCompanyId === "__new__") {
        if (!newCompanyName.trim()) {
          setJobError("Enter a company name, or choose an existing company.");
          return;
        }
        const created = await companiesApi.create(newCompanyName.trim());
        companyId = created.company.id;
        setCompanies((prev) => [...prev, created.company]);
      }
      await pipelineApi.createJob({
        title: jobTitle.trim(),
        department: jobDept.trim(),
        location: jobLoc.trim(),
        description: jobDesc.trim(),
        required_skills: parsedSkills,
        companyId,
      });
      setJobModalOpen(false);
      setJobTitle("");
      setJobDesc("");
      setNewCompanyName("");
      setJobCompanyId(companyId ?? "");
      await loadDashboard();
    } catch (err) {
      setJobError(
        err instanceof ApiClientError ? err.message : "Could not create job role.",
      );
    } finally {
      setCreatingJob(false);
    }
  }

  return (
    <AppShell
      requiredRole="recruiter"
      title="Recruiter Dashboard"
      subtitle="Pipeline health, active requisitions, and autonomous ATS fit evaluations."
      actions={
        <>
          <button
            type="button"
            onClick={() => setJobModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3.5 py-2 text-[13px] font-medium text-[#111827] hover:bg-[#F3F4F6] transition-colors"
          >
            <Plus className="h-4 w-4 text-[#4B5563]" aria-hidden="true" />
            <span>New Role</span>
          </button>
          <Link
            href="/screener"
            className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#18181B] px-3.5 py-2 text-[13px] font-medium text-[#FFFFFF] hover:bg-[#27272A] transition-colors"
          >
            <Sparkles className="h-4 w-4" aria-hidden="true" />
            <span>Screen Resume</span>
          </Link>
        </>
      }
    >
      {error && (
        <div
          role="alert"
          className="mb-6 flex items-center gap-2.5 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[13px] text-[#DC2626]"
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {/* KPI Summary Grid */}
      <section aria-label="Pipeline KPI metrics" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Active Roles"
          value={metrics.activeRoles}
          hint="Open hiring requisitions"
          icon={<Briefcase className="h-4 w-4" aria-hidden="true" />}
        />
        <KpiCard
          label="Resumes Screened"
          value={metrics.resumesScreened}
          hint={`Avg ATS fit: ${metrics.avgFitScore}/100`}
          icon={<FileCheck2 className="h-4 w-4" aria-hidden="true" />}
        />
        <KpiCard
          label="Shortlisted Count"
          value={metrics.shortlistedCount}
          hint="Auto-flagged at fit ≥ 75"
          icon={<Users className="h-4 w-4" aria-hidden="true" />}
        />
        <KpiCard
          label="Indexed Policies"
          value={metrics.indexedPolicies}
          hint="Grounded in PostgreSQL pgvector"
          icon={<BookOpenCheck className="h-4 w-4" aria-hidden="true" />}
        />
      </section>

      {/* Active Roles Overview */}
      <section aria-label="Active job requisitions" className="mt-8">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-[18px] leading-[26px] font-semibold tracking-[-0.015em] text-[#111827]">
            Active Job Roles
          </h2>
          <span className="font-mono text-[12px] text-[#4B5563]">
            {jobs.length} roles
          </span>
        </div>
        {jobs.length === 0 ? (
          <div className="rounded-[8px] border border-[#E5E7EB] bg-[#F9FAFB] p-6 text-center text-[14px] text-[#4B5563]">
            No active job roles found. Create a role to begin structured ATS screening.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {jobs.slice(0, 6).map((job) => (
              <article
                key={job.id}
                className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-4 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-[15px] leading-[22px] font-semibold tracking-[-0.01em] text-[#111827]">
                      {job.title}
                    </h3>
                    <Badge tone="success">{job.status}</Badge>
                  </div>
                  <p className="mt-1 text-[12px] text-[#4B5563]">
                    {job.company_name ? `${job.company_name} · ` : ""}
                    {job.department} · {job.location}
                  </p>
                  <p className="mt-2.5 line-clamp-2 text-[13px] leading-[20px] text-[#4B5563]">
                    {job.description}
                  </p>
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5 pt-3 border-t border-[#E5E7EB]">
                  {(job.required_skills ?? []).slice(0, 4).map((skill) => (
                    <Badge key={skill} tone="neutral">
                      {skill}
                    </Badge>
                  ))}
                </div>
                <div className="mt-3 flex items-center gap-2 border-t border-[#E5E7EB] pt-3">
                  <Link
                    href={`/apply/${job.id}`}
                    className="truncate text-[12px] font-medium text-[#2563EB] hover:underline"
                  >
                    Public apply link
                  </Link>
                  <button
                    type="button"
                    onClick={() => void handleCopyApplyLink(job)}
                    className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-2 py-1 text-[12px] font-medium text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111827]"
                  >
                    {copiedJobId === job.id ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#059669]" aria-hidden="true" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{copiedJobId === job.id ? "Copied" : "Copy link"}</span>
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Candidate Pipeline Table */}
      <section className="mt-8">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <h2
            id={pipelineHeadingId}
            className="text-[18px] leading-[26px] font-semibold tracking-[-0.015em] text-[#111827]"
          >
            Candidate Screening Pipeline
          </h2>

          <div className="flex flex-wrap items-center gap-2.5">
            <div
              role="tablist"
              aria-label="Filter candidates by status"
              className="inline-flex flex-wrap rounded-[6px] border border-[#E5E7EB] bg-[#F9FAFB] p-0.5"
            >
              {STATUS_TABS.map((tab) => (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === tab}
                  onClick={() => setStatusFilter(tab)}
                  className={`rounded-[4px] px-3 py-1 text-[12px] font-medium transition-colors ${
                    statusFilter === tab
                      ? "bg-[#FFFFFF] text-[#111827] border border-[#E5E7EB]"
                      : "text-[#4B5563] hover:text-[#111827] border border-transparent"
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={exporting !== null}
              onClick={() => void handleExport("csv")}
              className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-1.5 text-[12px] font-medium text-[#111827] hover:bg-[#F3F4F6] disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5 text-[#4B5563]" aria-hidden="true" />
              <span>{exporting === "csv" ? "Exporting..." : "Export CSV"}</span>
            </button>
            <button
              type="button"
              disabled={exporting !== null}
              onClick={() => void handleExport("json")}
              className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-1.5 text-[12px] font-medium text-[#111827] hover:bg-[#F3F4F6] disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5 text-[#4B5563]" aria-hidden="true" />
              <span>{exporting === "json" ? "Exporting..." : "Export JSON"}</span>
            </button>
          </div>
        </div>

        <div
          role="region"
          tabIndex={0}
          aria-labelledby={pipelineHeadingId}
          className="overflow-x-auto rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF]"
        >
          <table className="w-full border-collapse text-left">
            <thead className="sticky top-0 bg-[#F9FAFB] border-b border-[#E5E7EB]">
              <tr>
                <th scope="col" className="px-4 py-3 text-[13px] font-medium text-[#4B5563]">
                  Candidate
                </th>
                <th scope="col" className="px-4 py-3 text-[13px] font-medium text-[#4B5563]">
                  Target Role
                </th>
                <th scope="col" className="px-4 py-3 text-[13px] font-medium text-[#4B5563]">
                  ATS Fit Score
                </th>
                <th scope="col" className="px-4 py-3 text-[13px] font-medium text-[#4B5563]">
                  Skill Coverage
                </th>
                <th scope="col" className="px-4 py-3 text-[13px] font-medium text-[#4B5563]">
                  Status
                </th>
                <th scope="col" className="px-4 py-3 text-[13px] font-medium text-[#4B5563] text-right">
                  Details
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-[13px] text-[#4B5563]">
                    Loading candidate pipeline...
                  </td>
                </tr>
              ) : candidates.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-[13px] text-[#4B5563]">
                    No candidates match this filter. Upload a resume in the ATS Screener to populate the pipeline.
                  </td>
                </tr>
              ) : (
                candidates.map((cand) => (
                  <tr
                    key={cand.id}
                    className="hover:bg-[#F3F4F6]/60 transition-colors"
                  >
                    <th scope="row" className="px-4 py-3.5 font-normal">
                      <div className="text-[14px] font-medium text-[#111827]">
                        {cand.full_name}
                      </div>
                      <div className="text-[12px] text-[#9CA3AF]">
                        {cand.email ?? cand.resume_filename}
                      </div>
                    </th>
                    <td className="px-4 py-3.5 text-[13px] text-[#4B5563]">
                      {cand.role_title}
                    </td>
                    <td className="px-4 py-3.5">
                      <Badge tone={scoreTone(cand.fit_score)} mono>
                        {cand.fit_score}/100
                      </Badge>
                    </td>
                    <td className="px-4 py-3.5 text-[12px] text-[#4B5563]">
                      <span className="font-mono text-[#059669]">
                        {cand.matched_skills?.length ?? 0} matched
                      </span>
                      <span className="mx-1.5 text-[#D1D5DB]">·</span>
                      <span className="font-mono text-[#DC2626]">
                        {cand.missing_skills?.length ?? 0} missing
                      </span>
                    </td>
                    <td className="px-4 py-3.5">
                      <Badge tone={statusTone(cand.status)}>{cand.status}</Badge>
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <button
                        type="button"
                        onClick={() => openCandidateModal(cand)}
                        className="rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-2.5 py-1 text-[12px] font-medium text-[#2563EB] hover:bg-[#F3F4F6] transition-colors"
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Candidate Inspection Modal */}
      <ModalDialog
        open={Boolean(selectedCandidate)}
        onClose={() => setSelectedCandidate(null)}
        title={selectedCandidate?.full_name ?? "Candidate Inspection"}
        subtitle={
          selectedCandidate
            ? `${selectedCandidate.role_title} · ${selectedCandidate.resume_filename}`
            : undefined
        }
      >
        {selectedCandidate && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[#E5E7EB] bg-[#F9FAFB] p-4">
              <div>
                <span className="text-[12px] font-medium text-[#4B5563]">
                  Overall ATS Fit Score
                </span>
                <div className="mt-0.5 font-mono text-[28px] font-semibold text-[#111827]">
                  {selectedCandidate.fit_score}
                  <span className="text-[14px] font-normal text-[#9CA3AF]">/100</span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(["Shortlisted", "Review", "Rejected"] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => handleStatusUpdate(selectedCandidate.id, st)}
                    className={`rounded-[6px] border px-3 py-1.5 text-[12px] font-medium transition-colors ${
                      selectedCandidate.status === st
                        ? "border-[#18181B] bg-[#18181B] text-[#FFFFFF]"
                        : "border-[#E5E7EB] bg-[#FFFFFF] text-[#4B5563] hover:bg-[#F3F4F6]"
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <h2 className="text-[14px] font-semibold text-[#111827] mb-1.5">
                Executive Summary
              </h2>
              <p className="text-[14px] leading-[22px] text-[#4B5563]">
                {selectedCandidate.summary || "No summary recorded."}
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded-[8px] border border-[#E5E7EB] p-3.5">
                <h3 className="text-[13px] font-semibold text-[#111827] mb-2">
                  Matched Skills
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {selectedCandidate.matched_skills.length > 0 ? (
                    selectedCandidate.matched_skills.map((s) => (
                      <Badge key={s} tone="success">
                        {s}
                      </Badge>
                    ))
                  ) : (
                    <span className="text-[12px] text-[#9CA3AF]">None recorded</span>
                  )}
                </div>
              </div>
              <div className="rounded-[8px] border border-[#E5E7EB] p-3.5">
                <h3 className="text-[13px] font-semibold text-[#111827] mb-2">
                  Missing Skills
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {selectedCandidate.missing_skills.length > 0 ? (
                    selectedCandidate.missing_skills.map((s) => (
                      <Badge key={s} tone="danger">
                        {s}
                      </Badge>
                    ))
                  ) : (
                    <span className="text-[12px] text-[#059669]">No critical gaps</span>
                  )}
                </div>
              </div>
            </div>

            {selectedCandidate.interview_questions?.length > 0 && (
              <div>
                <h3 className="text-[14px] font-semibold text-[#111827] mb-2">
                  Tailored Interview Questions
                </h3>
                <ol className="space-y-2">
                  {selectedCandidate.interview_questions.map((q, idx) => (
                    <li
                      key={idx}
                      className="rounded-[6px] border border-[#E5E7EB] bg-[#F9FAFB] p-3 text-[13px] text-[#111827]"
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="font-mono text-[11px] font-medium text-[#2563EB]">
                          Q{idx + 1} · {q.category}
                        </span>
                        <Badge tone="neutral">{q.target_skill}</Badge>
                      </div>
                      <p className="leading-[20px] text-[#4B5563]">{q.question}</p>
                    </li>
                  ))}
                </ol>
              </div>
            )}

            {/* Shortlist & Automated Interview Invite */}
            <div className="rounded-[8px] border border-[#E5E7EB] bg-[#F9FAFB] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#111827]">
                  <Mail className="h-4 w-4 text-[#2563EB]" aria-hidden="true" />
                  Automated Interview Invite Draft
                </span>
                {selectedCandidate.invite_sent ? (
                  <Badge tone="success">Invite Sent</Badge>
                ) : selectedCandidate.fit_score >= 75 ? (
                  <Badge tone="success">Auto-Shortlist Ready (Fit ≥ 75)</Badge>
                ) : null}
              </div>
              <input
                type="text"
                aria-label="Interview invitation subject"
                value={inviteSubject}
                onChange={(e) => setInviteSubject(e.target.value)}
                className="w-full rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-1.5 text-[13px] text-[#111827]"
              />
              <textarea
                rows={4}
                aria-label="Interview invitation body"
                value={inviteBody}
                onChange={(e) => setInviteBody(e.target.value)}
                className="w-full rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-[12px] leading-[18px] text-[#111827]"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={sendingInvite}
                  onClick={() => void handleSendInvite()}
                  className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#18181B] px-3.5 py-2 text-[12px] font-medium text-[#FFFFFF] hover:bg-[#27272A] disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {sendingInvite
                      ? "Sending..."
                      : selectedCandidate.invite_sent
                        ? "Re-send & Update Invite"
                        : "Shortlist & Send Invite"}
                  </span>
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-[#E5E7EB] pt-3 text-[12px] text-[#9CA3AF]">
              <span className="inline-flex items-center gap-1 text-[#059669]">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                Bias-fairness filter active
              </span>
              <span className="font-mono">Engine: {selectedCandidate.llm_provider_used}</span>
            </div>
          </div>
        )}
      </ModalDialog>

      {/* New Job Role Modal */}
      <ModalDialog
        open={jobModalOpen}
        onClose={() => setJobModalOpen(false)}
        title="Create Job Requisition"
        subtitle="Add an open role for structured ATS resume screening."
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleCreateJob} className="space-y-4">
          {jobError && (
            <div
              role="alert"
              className="rounded-[6px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[13px] text-[#DC2626]"
            >
              {jobError}
            </div>
          )}

          <div>
            <label htmlFor="job-title" className="block text-[13px] font-medium text-[#111827] mb-1">
              Role Title
            </label>
            <input
              id="job-title"
              name="title"
              type="text"
              required
              value={jobTitle}
              onChange={(e) => setJobTitle(e.target.value)}
              placeholder="Senior AI Systems Engineer"
              className="w-full rounded-[6px] border border-[#E5E7EB] px-3 py-2 text-[14px] text-[#111827] focus:border-[#2563EB] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="job-company" className="block text-[13px] font-medium text-[#111827] mb-1">
              Company <span className="font-normal text-[#9CA3AF]">(optional)</span>
            </label>
            <select
              id="job-company"
              value={jobCompanyId}
              onChange={(e) => setJobCompanyId(e.target.value)}
              className="w-full rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-[14px] text-[#111827] focus:border-[#2563EB] focus:outline-none"
            >
              <option value="">No company</option>
              {companies.map((company) => (
                <option key={company.id} value={company.id}>
                  {company.name}
                </option>
              ))}
              <option value="__new__">+ Create new company…</option>
            </select>
            {jobCompanyId === "__new__" && (
              <input
                type="text"
                aria-label="New company name"
                value={newCompanyName}
                onChange={(e) => setNewCompanyName(e.target.value)}
                placeholder="Company name"
                className="mt-2 w-full rounded-[6px] border border-[#E5E7EB] px-3 py-2 text-[14px] text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#2563EB] focus:outline-none"
              />
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="job-dept" className="block text-[13px] font-medium text-[#111827] mb-1">
                Department
              </label>
              <input
                id="job-dept"
                name="department"
                type="text"
                required
                value={jobDept}
                onChange={(e) => setJobDept(e.target.value)}
                className="w-full rounded-[6px] border border-[#E5E7EB] px-3 py-2 text-[14px] text-[#111827] focus:border-[#2563EB] focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="job-loc" className="block text-[13px] font-medium text-[#111827] mb-1">
                Location
              </label>
              <input
                id="job-loc"
                name="location"
                type="text"
                required
                value={jobLoc}
                onChange={(e) => setJobLoc(e.target.value)}
                className="w-full rounded-[6px] border border-[#E5E7EB] px-3 py-2 text-[14px] text-[#111827] focus:border-[#2563EB] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="job-skills" className="block text-[13px] font-medium text-[#111827] mb-1">
              Required Skills (comma-separated)
            </label>
            <input
              id="job-skills"
              name="skills"
              type="text"
              value={jobSkills}
              onChange={(e) => setJobSkills(e.target.value)}
              className="w-full rounded-[6px] border border-[#E5E7EB] px-3 py-2 text-[14px] text-[#111827] focus:border-[#2563EB] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="job-desc" className="block text-[13px] font-medium text-[#111827] mb-1">
              Job Description
            </label>
            <textarea
              id="job-desc"
              name="description"
              required
              minLength={20}
              rows={4}
              value={jobDesc}
              onChange={(e) => setJobDesc(e.target.value)}
              placeholder="Describe core responsibilities, architecture ownership, and required technical depth..."
              className="w-full rounded-[6px] border border-[#E5E7EB] px-3 py-2 text-[14px] text-[#111827] focus:border-[#2563EB] focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setJobModalOpen(false)}
              className="rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-4 py-2 text-[13px] font-medium text-[#4B5563] hover:bg-[#F3F4F6]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creatingJob}
              className="rounded-[6px] bg-[#18181B] px-4 py-2 text-[13px] font-medium text-[#FFFFFF] hover:bg-[#27272A] disabled:opacity-50"
            >
              {creatingJob ? "Saving..." : "Create Role"}
            </button>
          </div>
        </form>
      </ModalDialog>
    </AppShell>
  );
}
