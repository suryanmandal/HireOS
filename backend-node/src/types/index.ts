export type UserRole = "recruiter" | "employee" | "candidate";

export interface UserRecord {
  id: string;
  email: string;
  password_hash: string;
  full_name: string;
  role: UserRole;
  created_at: string;
}

export interface PublicUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  isGuest?: boolean;
  createdAt: string;
}

export interface AuthTokenPayload {
  sub: string;
  email: string;
  fullName: string;
  role: UserRole;
  isGuest?: boolean;
}

export interface ApiErrorPayload {
  error: string;
  code: string;
  retryable: boolean;
}

export interface JobRecord {
  id: string;
  title: string;
  department: string;
  location: string;
  description: string;
  required_skills: string[];
  nice_to_have_skills: string[];
  min_years_experience: number;
  status: "active" | "paused" | "closed";
  created_by: string | null;
  created_at: string;
}

export interface CandidateRecord {
  id: string;
  job_id: string | null;
  full_name: string;
  email: string | null;
  role_title: string;
  resume_filename: string;
  fit_score: number;
  status: "Screened" | "Shortlisted" | "Review" | "Rejected";
  matched_skills: string[];
  partial_skills: string[];
  missing_skills: string[];
  ats_formatting_checks: Array<{
    check: string;
    passed: boolean;
    detail: string;
  }>;
  interview_questions: Array<{
    question: string;
    category: string;
    target_skill: string;
  }>;
  strengths: string[];
  gaps: string[];
  summary: string;
  bias_audit_passed: boolean;
  llm_provider_used: string;
  draft_invite_subject: string | null;
  draft_invite_body: string | null;
  invite_sent: boolean;
  created_at: string;
}

export interface DashboardMetrics {
  activeRoles: number;
  resumesScreened: number;
  shortlistedCount: number;
  indexedPolicies: number;
  avgFitScore: number;
}
