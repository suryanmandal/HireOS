import type {
  ApiErrorPayload,
  AuthResponse,
  Candidate,
  DashboardMetrics,
  Job,
  PolicyDocument,
  RagQueryResponse,
  AtsScreenResponse,
  CandidateAnalyzeResponse,
  User,
  UserRole,
} from "./types";

const NODE_API_URL =
  process.env.NEXT_PUBLIC_NODE_API_URL ?? "http://localhost:4000";
const AI_API_URL =
  process.env.NEXT_PUBLIC_AI_API_URL ?? "http://localhost:8000";

const TOKEN_STORAGE_KEY = "hireos_token";

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly retryable: boolean;

  constructor(status: number, payload: ApiErrorPayload) {
    super(payload.error);
    this.name = "ApiClientError";
    this.status = status;
    this.code = payload.code;
    this.retryable = payload.retryable;
  }
}

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setStoredToken(token: string | null): void {
  if (typeof window === "undefined") return;
  if (token) {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

async function request<T>(
  baseUrl: string,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init.headers);

  if (!(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers,
    });
  } catch {
    throw new ApiClientError(503, {
      error: "Unable to reach HireOS backend service. Verify containers or local dev servers are running.",
      code: "SERVICE_UNREACHABLE",
      retryable: true,
    });
  }

  if (!response.ok) {
    let payload: ApiErrorPayload = {
      error: `Request failed with status ${response.status}`,
      code: "HTTP_ERROR",
      retryable: response.status >= 500,
    };
    try {
      const parsed = (await response.json()) as Partial<ApiErrorPayload> & {
        detail?: string;
      };
      if (parsed.error) {
        payload = {
          error: parsed.error,
          code: parsed.code ?? "HTTP_ERROR",
          retryable: Boolean(parsed.retryable),
        };
      } else if (parsed.detail) {
        payload.error = String(parsed.detail);
      }
    } catch {
      // keep default error payload
    }
    throw new ApiClientError(response.status, payload);
  }

  if (response.status === 204) {
    return null as T;
  }
  return (await response.json()) as T;
}

export const authApi = {
  login(email: string, password: string): Promise<AuthResponse> {
    return request<AuthResponse>(NODE_API_URL, "/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
  },
  register(payload: {
    email: string;
    password: string;
    fullName: string;
    role: UserRole;
  }): Promise<AuthResponse> {
    return request<AuthResponse>(NODE_API_URL, "/api/auth/register", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  guest(role: UserRole): Promise<AuthResponse> {
    return request<AuthResponse>(NODE_API_URL, "/api/auth/guest", {
      method: "POST",
      body: JSON.stringify({ role }),
    });
  },
  me(): Promise<{ user: User }> {
    return request<{ user: User }>(NODE_API_URL, "/api/auth/me");
  },
};

export const pipelineApi = {
  getMetrics(): Promise<DashboardMetrics> {
    return request<DashboardMetrics>(NODE_API_URL, "/api/dashboard/metrics");
  },
  listJobs(): Promise<{ jobs: Job[] }> {
    return request<{ jobs: Job[] }>(NODE_API_URL, "/api/jobs");
  },
  createJob(payload: {
    title: string;
    department: string;
    location: string;
    description: string;
    required_skills: string[];
    nice_to_have_skills?: string[];
    min_years_experience?: number;
  }): Promise<{ job: Job }> {
    return request<{ job: Job }>(NODE_API_URL, "/api/jobs", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  listCandidates(status?: string): Promise<{ candidates: Candidate[] }> {
    const query = status && status !== "All" ? `?status=${encodeURIComponent(status)}` : "";
    return request<{ candidates: Candidate[] }>(
      NODE_API_URL,
      `/api/candidates${query}`,
    );
  },
  updateCandidateStatus(
    candidateId: string,
    status: Candidate["status"],
  ): Promise<{ candidate: Candidate }> {
    return request<{ candidate: Candidate }>(
      NODE_API_URL,
      `/api/candidates/${candidateId}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ status }),
      },
    );
  },
  sendShortlistInvite(
    candidateId: string,
    payload: { subject?: string; body?: string; recipientEmail?: string },
  ): Promise<{ candidate: Candidate; inviteId: string }> {
    return request<{ candidate: Candidate; inviteId: string }>(
      NODE_API_URL,
      `/api/candidates/${candidateId}/shortlist-invite`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },
  async downloadExport(
    format: "csv" | "json",
    status?: string,
  ): Promise<void> {
    const token = getStoredToken();
    const params = new URLSearchParams({ format });
    if (status && status !== "All") {
      params.set("status", status);
    }
    const response = await fetch(
      `${NODE_API_URL}/api/candidates/export?${params.toString()}`,
      {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      },
    );
    if (!response.ok) {
      throw new ApiClientError(response.status, {
        error: `Failed to export candidate shortlist (${response.status})`,
        code: "EXPORT_FAILED",
        retryable: response.status >= 500,
      });
    }
    const blob = await response.blob();
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `hireos_candidates_shortlist.${format}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  },
};

export const aiApi = {
  screenResume(formData: FormData): Promise<AtsScreenResponse> {
    return request<AtsScreenResponse>(AI_API_URL, "/api/v1/ats/screen", {
      method: "POST",
      body: formData,
    });
  },
  /**
   * Candidate self-service ATS analysis. FormData fields: `file`
   * (PDF/DOCX, optional), `resume_text` (optional), `job_title`
   * (optional), `job_description` (optional). Without a job description
   * the response carries resume health only (`job_fit_score: null`).
   */
  analyzeCandidate(formData: FormData): Promise<CandidateAnalyzeResponse> {
    return request<CandidateAnalyzeResponse>(
      AI_API_URL,
      "/api/v1/ats/candidate-analyze",
      {
        method: "POST",
        body: formData,
      },
    );
  },
  listPolicyDocuments(): Promise<{ documents: PolicyDocument[] }> {
    return request<{ documents: PolicyDocument[] }>(
      AI_API_URL,
      "/api/v1/rag/documents",
    );
  },
  ingestPolicyDocument(formData: FormData): Promise<{
    document: PolicyDocument;
    chunks_indexed: number;
  }> {
    return request<{ document: PolicyDocument; chunks_indexed: number }>(
      AI_API_URL,
      "/api/v1/rag/ingest",
      {
        method: "POST",
        body: formData,
      },
    );
  },
  deletePolicyDocument(documentId: string): Promise<void> {
    return request<void>(AI_API_URL, `/api/v1/rag/documents/${documentId}`, {
      method: "DELETE",
    });
  },
  queryPolicies(payload: {
    question: string;
    top_k?: number;
    document_id?: string | null;
  }): Promise<RagQueryResponse> {
    return request<RagQueryResponse>(AI_API_URL, "/api/v1/rag/query", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
};
