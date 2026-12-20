"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Download } from "lucide-react";
import { AppShell } from "@/components/ui/AppShell";
import { useAuth } from "@/components/auth/AuthProvider";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { ApiClientError, pipelineApi, recruiterApi } from "@/lib/api";
import {
  APPLICATION_STAGES,
  type ApplicationStage,
  type Job,
  type RecruiterApplication,
} from "@/lib/types";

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

function scoreTone(score: number): BadgeTone {
  if (score >= 75) return "success";
  if (score >= 55) return "warning";
  return "danger";
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiClientError ? err.message : fallback;
}

export default function PipelinePage() {
  const { user } = useAuth();
  const [applications, setApplications] = useState<RecruiterApplication[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [stageFilter, setStageFilter] = useState<string>("");
  const [jobFilter, setJobFilter] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [exporting, setExporting] = useState<"csv" | "json" | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [notesDraft, setNotesDraft] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await recruiterApi.listApplications({
        jobId: jobFilter || undefined,
        stage: stageFilter || undefined,
      });
      setApplications(res.applications);
      setNotesDraft(
        Object.fromEntries(
          res.applications.map((a) => [a.id, a.recruiter_notes ?? ""]),
        ),
      );
    } catch (err) {
      setError(errorMessage(err, "Unable to load applications from the backend."));
      setApplications([]);
    } finally {
      setLoading(false);
    }
  }, [jobFilter, stageFilter]);

  // Reload once the (guest) recruiter session/token is established.
  const sessionKey = user ? `${user.id}:${user.role}` : "";
  useEffect(() => {
    if (user?.role === "recruiter") void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, sessionKey]);

  useEffect(() => {
    pipelineApi
      .listJobs()
      .then((res) => setJobs(res.jobs))
      .catch(() => {
        // Job filter is optional; pipeline still works without it.
      });
  }, []);

  async function handleStageChange(
    application: RecruiterApplication,
    stage: ApplicationStage,
  ) {
    setUpdatingId(application.id);
    setError(null);
    setNotice(null);
    try {
      const res = await recruiterApi.updateApplication(application.id, { stage });
      setApplications((prev) =>
        prev.map((a) =>
          a.id === application.id ? { ...a, ...(res.application ?? { stage }) } : a,
        ),
      );
      setNotice(
        `${application.candidate_name ?? "Candidate"} moved to ${stage}.`,
      );
    } catch (err) {
      setError(errorMessage(err, "Failed to update application stage."));
    } finally {
      setUpdatingId(null);
    }
  }

  async function handleSaveNotes(application: RecruiterApplication) {
    setUpdatingId(application.id);
    setError(null);
    setNotice(null);
    try {
      const notes = notesDraft[application.id] ?? "";
      const res = await recruiterApi.updateApplication(application.id, {
        recruiterNotes: notes,
      });
      setApplications((prev) =>
        prev.map((a) =>
          a.id === application.id
            ? { ...a, ...(res.application ?? { recruiter_notes: notes }) }
            : a,
        ),
      );
      setNotice(`Notes saved for ${application.candidate_name ?? "candidate"}.`);
    } catch (err) {
      setError(errorMessage(err, "Failed to save recruiter notes."));
    } finally {
      setUpdatingId(null);
    }
  }

  async function handleExport(format: "csv" | "json") {
    setExporting(format);
    setError(null);
    try {
      await recruiterApi.downloadApplicationsExport(format);
    } catch (err) {
      setError(errorMessage(err, "Export failed."));
    } finally {
      setExporting(null);
    }
  }

  return (
    <AppShell
      requiredRole="recruiter"
      title="Application Pipeline"
      subtitle="Candidate applications ranked by job-fit score. Move stages, keep notes, and export the pipeline."
      actions={
        <>
          <button
            type="button"
            disabled={exporting !== null}
            onClick={() => void handleExport("csv")}
            className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-[13px] font-medium text-[#111827] hover:bg-[#F3F4F6] disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5 text-[#4B5563]" aria-hidden="true" />
            <span>{exporting === "csv" ? "Exporting..." : "Export CSV"}</span>
          </button>
          <button
            type="button"
            disabled={exporting !== null}
            onClick={() => void handleExport("json")}
            className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-[13px] font-medium text-[#111827] hover:bg-[#F3F4F6] disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5 text-[#4B5563]" aria-hidden="true" />
            <span>{exporting === "json" ? "Exporting..." : "Export JSON"}</span>
          </button>
        </>
      }
    >
      {error && (
        <div
          role="alert"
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

      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div>
          <label
            htmlFor="pipeline-stage-filter"
            className="mb-1.5 block text-[13px] font-medium text-[#111827]"
          >
            Stage
          </label>
          <select
            id="pipeline-stage-filter"
            value={stageFilter}
            onChange={(e) => setStageFilter(e.target.value)}
            className="rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-[14px] text-[#111827] focus:border-[#2563EB] focus:outline-none"
          >
            <option value="">All stages</option>
            {APPLICATION_STAGES.map((stage) => (
              <option key={stage} value={stage}>
                {stage}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label
            htmlFor="pipeline-job-filter"
            className="mb-1.5 block text-[13px] font-medium text-[#111827]"
          >
            Job
          </label>
          <select
            id="pipeline-job-filter"
            value={jobFilter}
            onChange={(e) => setJobFilter(e.target.value)}
            className="max-w-[320px] rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-[14px] text-[#111827] focus:border-[#2563EB] focus:outline-none"
          >
            <option value="">All jobs</option>
            {jobs.map((job) => (
              <option key={job.id} value={job.id}>
                {job.title}
                {job.company_name ? ` · ${job.company_name}` : ""}
              </option>
            ))}
          </select>
        </div>
        <span className="pb-2 font-mono text-[12px] text-[#4B5563]">
          {applications.length} applications
        </span>
      </div>

      <div className="overflow-x-auto rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF]">
        <table className="w-full border-collapse text-left">
          <thead className="border-b border-[#E5E7EB] bg-[#F9FAFB]">
            <tr>
              <th scope="col" className="px-4 py-3 text-[13px] font-medium text-[#4B5563]">
                Rank / Candidate
              </th>
              <th scope="col" className="px-4 py-3 text-[13px] font-medium text-[#4B5563]">
                Job
              </th>
              <th scope="col" className="px-4 py-3 text-[13px] font-medium text-[#4B5563]">
                Scores
              </th>
              <th scope="col" className="px-4 py-3 text-[13px] font-medium text-[#4B5563]">
                Stage
              </th>
              <th scope="col" className="px-4 py-3 text-[13px] font-medium text-[#4B5563]">
                Recruiter notes
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E5E7EB]">
            {loading ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-[13px] text-[#4B5563]">
                  Loading applications...
                </td>
              </tr>
            ) : applications.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-[13px] text-[#4B5563]">
                  No applications match these filters. Share a job&apos;s public
                  apply link from the dashboard to start receiving applications.
                </td>
              </tr>
            ) : (
              applications.map((application, idx) => (
                <tr key={application.id} className="align-top hover:bg-[#F3F4F6]/60">
                  <th scope="row" className="px-4 py-3.5 font-normal">
                    <div className="text-[14px] font-medium text-[#111827]">
                      <span className="mr-1.5 font-mono text-[12px] text-[#9CA3AF]">
                        #{idx + 1}
                      </span>
                      {application.candidate_name ?? "Candidate"}
                    </div>
                    <div className="text-[12px] text-[#9CA3AF]">
                      {application.candidate_email ??
                        application.resume_filename ??
                        ""}
                    </div>
                    {application.created_at && (
                      <div className="text-[12px] text-[#9CA3AF]">
                        Applied{" "}
                        {new Date(application.created_at).toLocaleDateString(
                          undefined,
                          { dateStyle: "medium" },
                        )}
                      </div>
                    )}
                  </th>
                  <td className="px-4 py-3.5 text-[13px] text-[#4B5563]">
                    <div className="font-medium text-[#111827]">
                      {application.job_title ?? "—"}
                    </div>
                    {application.company_name && (
                      <div>{application.company_name}</div>
                    )}
                  </td>
                  <td className="px-4 py-3.5">
                    <div className="flex flex-col items-start gap-1.5">
                      {application.job_fit_score != null ? (
                        <Badge tone={scoreTone(application.job_fit_score)} mono>
                          Fit {Math.round(application.job_fit_score)}/100
                        </Badge>
                      ) : (
                        <Badge tone="neutral" mono>
                          Fit —
                        </Badge>
                      )}
                      {application.resume_health_score != null && (
                        <Badge tone="neutral" mono>
                          Health {Math.round(application.resume_health_score)}/100
                        </Badge>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3.5">
                    <div className="flex flex-col items-start gap-1.5">
                      <Badge tone={stageTone(application.stage)}>
                        {application.stage}
                      </Badge>
                      <select
                        aria-label={`Stage for ${application.candidate_name ?? "candidate"}`}
                        value={application.stage}
                        disabled={updatingId === application.id}
                        onChange={(e) =>
                          void handleStageChange(
                            application,
                            e.target.value as ApplicationStage,
                          )
                        }
                        className="rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-2 py-1.5 text-[13px] text-[#111827] focus:border-[#2563EB] focus:outline-none disabled:opacity-50"
                      >
                        {APPLICATION_STAGES.map((stage) => (
                          <option key={stage} value={stage}>
                            {stage}
                          </option>
                        ))}
                      </select>
                    </div>
                  </td>
                  <td className="min-w-[220px] px-4 py-3.5">
                    <textarea
                      rows={2}
                      aria-label={`Recruiter notes for ${application.candidate_name ?? "candidate"}`}
                      placeholder="Add a note..."
                      value={notesDraft[application.id] ?? ""}
                      onChange={(e) =>
                        setNotesDraft((prev) => ({
                          ...prev,
                          [application.id]: e.target.value,
                        }))
                      }
                      className="w-full rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-2.5 py-1.5 text-[13px] leading-[19px] text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#2563EB] focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={
                        updatingId === application.id ||
                        (notesDraft[application.id] ?? "") ===
                          (application.recruiter_notes ?? "")
                      }
                      onClick={() => void handleSaveNotes(application)}
                      className="mt-1.5 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-2.5 py-1 text-[12px] font-medium text-[#111827] hover:bg-[#F3F4F6] disabled:opacity-50"
                    >
                      {updatingId === application.id ? "Saving..." : "Save notes"}
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </AppShell>
  );
}
