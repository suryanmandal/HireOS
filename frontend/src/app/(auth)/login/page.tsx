"use client";

import React, { useEffect, useId, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  Briefcase,
  Eye,
  FileCheck2,
  EyeOff,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { ApiClientError } from "@/lib/api";
import { ROLE_HOME, type UserRole } from "@/lib/types";

export default function LoginPage() {
  const { user, loading, login, register } = useAuth();
  const router = useRouter();

  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState<UserRole>("recruiter");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const headingId = useId();
  const emailId = useId();
  const passwordId = useId();
  const nameId = useId();

  useEffect(() => {
    if (!loading && user && !user.isGuest) {
      router.replace(ROLE_HOME[user.role]);
    }
  }, [user, loading, router]);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);

    try {
      const signedInUser =
        mode === "login"
          ? await login(email.trim(), password)
          : await register({
              email: email.trim(),
              password,
              fullName: fullName.trim(),
              role,
            });
      router.push(ROLE_HOME[signedInUser.role]);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg("Unable to authenticate. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  // Seeded demo accounts exist for recruiter/employee only; candidates
  // register (or use guest mode from the landing page).
  async function handleDemoLogin(demoRole: Exclude<UserRole, "candidate">) {
    setErrorMsg(null);
    setMode("login");
    const demoEmail =
      demoRole === "recruiter" ? "recruiter@hireos.io" : "employee@hireos.io";
    const demoPassword =
      demoRole === "recruiter" ? "Recruiter123!" : "Employee123!";
    setEmail(demoEmail);
    setPassword(demoPassword);
    setSubmitting(true);

    try {
      const signedInUser = await login(demoEmail, demoPassword);
      router.push(ROLE_HOME[signedInUser.role]);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg("Demo sign-in failed. Ensure backend-node and PostgreSQL are running.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#FFFFFF] flex flex-col justify-center px-4 py-12">
      <div className="mx-auto w-full max-w-[420px]">
        <div className="mb-5">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#4B5563] hover:text-[#111827]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to Home</span>
          </Link>
        </div>

        <div className="mb-8">
          <div className="inline-flex items-center gap-2 rounded-[6px] border border-[#E5E7EB] bg-[#F9FAFB] px-2.5 py-1 text-[12px] font-medium text-[#4B5563]">
            <ShieldCheck className="h-3.5 w-3.5 text-[#2563EB]" aria-hidden="true" />
            <span>HireOS Talent & Policy Workspace</span>
          </div>
          <h1
            id={headingId}
            className="mt-4 text-[24px] leading-[32px] font-semibold tracking-[-0.02em] text-[#111827]"
          >
            {mode === "login" ? "Sign in to HireOS" : "Create your HireOS account"}
          </h1>
          <p className="mt-1.5 text-[14px] leading-[22px] text-[#4B5563]">
            {mode === "login"
              ? "Access autonomous ATS resume screening and citation-backed HR policy Q&A."
              : "Choose your workspace role: Recruiter ATS tools, your Candidate resume score, or the Employee HR Copilot."}
          </p>
        </div>

        <div className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-6">
          <div
            role="tablist"
            aria-label="Authentication mode"
            className="mb-5 grid grid-cols-2 rounded-[6px] border border-[#E5E7EB] bg-[#F9FAFB] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === "login"}
              onClick={() => {
                setMode("login");
                setErrorMsg(null);
              }}
              className={`rounded-[4px] py-1.5 text-[13px] font-medium transition-colors ${
                mode === "login"
                  ? "bg-[#FFFFFF] text-[#111827] border border-[#E5E7EB]"
                  : "text-[#4B5563] hover:text-[#111827]"
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "register"}
              onClick={() => {
                setMode("register");
                setErrorMsg(null);
              }}
              className={`rounded-[4px] py-1.5 text-[13px] font-medium transition-colors ${
                mode === "register"
                  ? "bg-[#FFFFFF] text-[#111827] border border-[#E5E7EB]"
                  : "text-[#4B5563] hover:text-[#111827]"
              }`}
            >
              Register
            </button>
          </div>

          {errorMsg && (
            <div
              role="alert"
              aria-live="polite"
              className="mb-4 flex items-start gap-2 rounded-[6px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2.5 text-[13px] text-[#DC2626]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          <form
            onSubmit={handleSubmit}
            aria-labelledby={headingId}
            className="space-y-4"
          >
            {mode === "register" && (
              <div>
                <label
                  htmlFor={nameId}
                  className="block text-[13px] font-medium text-[#111827] mb-1.5"
                >
                  Full name
                </label>
                <input
                  id={nameId}
                  name="fullName"
                  type="text"
                  autoComplete="name"
                  required
                  minLength={2}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Elena Vance"
                  className="w-full min-h-[42px] rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-[14px] text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#2563EB] focus:outline-none"
                />
              </div>
            )}

            <div>
              <label
                htmlFor={emailId}
                className="block text-[13px] font-medium text-[#111827] mb-1.5"
              >
                Work email
              </label>
              <input
                id={emailId}
                name="email"
                type="email"
                autoComplete="username"
                spellCheck={false}
                autoCapitalize="none"
                autoCorrect="off"
                enterKeyHint="next"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
                className="w-full min-h-[42px] rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-[14px] text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#2563EB] focus:outline-none"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor={passwordId}
                  className="block text-[13px] font-medium text-[#111827]"
                >
                  Password
                </label>
                {mode === "register" && (
                  <span className="text-[12px] text-[#4B5563]">Min. 8 characters</span>
                )}
              </div>
              <div className="relative">
                <input
                  id={passwordId}
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete={
                    mode === "login" ? "current-password" : "new-password"
                  }
                  enterKeyHint="done"
                  required
                  minLength={mode === "register" ? 8 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="w-full min-h-[42px] rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 pr-10 py-2 text-[14px] text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#2563EB] focus:outline-none"
                />
                <button
                  type="button"
                  aria-pressed={showPassword}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute inset-y-0 right-0 flex items-center px-3 text-[#4B5563] hover:text-[#111827]"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            {mode === "register" && (
              <fieldset className="pt-1">
                <legend className="text-[13px] font-medium text-[#111827] mb-2">
                  Workspace role
                </legend>
                <div className="grid grid-cols-3 gap-2.5">
                  <label
                    className={`flex cursor-pointer flex-col items-start gap-1.5 rounded-[6px] border px-3 py-2.5 text-[13px] font-medium transition-colors ${
                      role === "recruiter"
                        ? "border-[#18181B] bg-[#F9FAFB] text-[#111827]"
                        : "border-[#E5E7EB] bg-[#FFFFFF] text-[#4B5563] hover:bg-[#F3F4F6]"
                    }`}
                  >
                    <input
                      type="radio"
                      name="role"
                      value="recruiter"
                      checked={role === "recruiter"}
                      onChange={() => setRole("recruiter")}
                      className="accent-[#18181B]"
                    />
                    <Briefcase className="h-4 w-4" aria-hidden="true" />
                    <span>Recruiter</span>
                  </label>
                  <label
                    className={`flex cursor-pointer flex-col items-start gap-1.5 rounded-[6px] border px-3 py-2.5 text-[13px] font-medium transition-colors ${
                      role === "employee"
                        ? "border-[#18181B] bg-[#F9FAFB] text-[#111827]"
                        : "border-[#E5E7EB] bg-[#FFFFFF] text-[#4B5563] hover:bg-[#F3F4F6]"
                    }`}
                  >
                    <input
                      type="radio"
                      name="role"
                      value="employee"
                      checked={role === "employee"}
                      onChange={() => setRole("employee")}
                      className="accent-[#18181B]"
                    />
                    <UserCheck className="h-4 w-4" aria-hidden="true" />
                    <span>Employee</span>
                  </label>
                  <label
                    className={`flex cursor-pointer flex-col items-start gap-1.5 rounded-[6px] border px-3 py-2.5 text-[13px] font-medium transition-colors ${
                      role === "candidate"
                        ? "border-[#18181B] bg-[#F9FAFB] text-[#111827]"
                        : "border-[#E5E7EB] bg-[#FFFFFF] text-[#4B5563] hover:bg-[#F3F4F6]"
                    }`}
                  >
                    <input
                      type="radio"
                      name="role"
                      value="candidate"
                      checked={role === "candidate"}
                      onChange={() => setRole("candidate")}
                      className="accent-[#18181B]"
                    />
                    <FileCheck2 className="h-4 w-4" aria-hidden="true" />
                    <span>Candidate</span>
                  </label>
                </div>
              </fieldset>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[42px] rounded-[6px] bg-[#18181B] px-4 py-2 text-[14px] font-medium text-[#FFFFFF] hover:bg-[#27272A] disabled:opacity-50 transition-colors"
            >
              {submitting
                ? "Authenticating..."
                : mode === "login"
                  ? "Sign in"
                  : "Create account"}
            </button>
          </form>

          <div className="mt-6 border-t border-[#E5E7EB] pt-5">
            <p className="text-[12px] font-medium text-[#4B5563] mb-2.5">
              Quick Workspace Access (Seeded Accounts)
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleDemoLogin("recruiter")}
                className="flex items-center justify-center gap-1.5 rounded-[6px] border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-medium text-[#111827] hover:bg-[#F3F4F6] disabled:opacity-50 transition-colors"
              >
                <Briefcase className="h-3.5 w-3.5 text-[#4B5563]" aria-hidden="true" />
                <span>Recruiter</span>
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleDemoLogin("employee")}
                className="flex items-center justify-center gap-1.5 rounded-[6px] border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-medium text-[#111827] hover:bg-[#F3F4F6] disabled:opacity-50 transition-colors"
              >
                <UserCheck className="h-3.5 w-3.5 text-[#4B5563]" aria-hidden="true" />
                <span>Employee</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
