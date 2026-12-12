export type UserRole = "recruiter" | "employee";

export interface User {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  isGuest?: boolean;
  createdAt: string;
}

export interface AuthResponse {
  token: string;
  user: User;
}

export interface ApiErrorPayload {
  error: string;
  code: string;
  retryable: boolean;
}

export interface Job {
  id: string;
  title: string;
  department: string;
  location: string;
  description: string;
  required_skills: string[];
  nice_to_have_skills: string[];
  min_years_experience: number;
  status: "active" | "paused" | "closed";
  created_at: string;
}

export interface AtsFormattingCheck {
  check: string;
  passed: boolean;
  detail: string;
}

export interface InterviewQuestion {
  question: string;
  category: string;
  target_skill: string;
}

export interface Candidate {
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
  ats_formatting_checks: AtsFormattingCheck[];
  interview_questions: InterviewQuestion[];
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

export interface AtsScreenResponse {
  candidate_id: string | null;
  candidate_name: string;
  candidate_email: string | null;
  role_title: string;
  fit_score: number;
  status: "Screened" | "Shortlisted" | "Review" | "Rejected";
  auto_shortlisted: boolean;
  matched_skills: string[];
  partial_skills: string[];
  missing_skills: string[];
  ats_formatting_checks: AtsFormattingCheck[];
  strengths: string[];
  gaps: string[];
  summary: string;
  interview_questions: InterviewQuestion[];
  draft_invite_subject: string | null;
  draft_invite_body: string | null;
  bias_audit_passed: boolean;
  llm_provider_used: string;
  warnings: string[];
}

export interface PolicyDocument {
  id: string;
  filename: string;
  file_size_bytes: number;
  page_count: number;
  chunk_count: number;
  embedding_model: string;
  uploaded_by: string | null;
  uploaded_at: string;
}

export interface RagCitation {
  filename: string;
  page_number: number;
  chunk_index: number;
  excerpt: string;
  similarity: number;
}

export interface RagQueryResponse {
  answer: string;
  grounded: boolean;
  citations: RagCitation[];
  llm_provider_used: string;
}
