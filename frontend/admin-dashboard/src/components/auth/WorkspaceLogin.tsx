import { useAdminText } from "@/i18n/admin-text";
import { AdminLanguageButton } from "@/i18n/AdminLanguageButton";
import { useEffect, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  Clock3,
  Eye,
  EyeOff,
  Loader2,
  LockKeyhole,
  Mail,
  Monitor,
  Moon,
  ShieldCheck,
  Sun,
  UserRoundCheck,
} from "lucide-react";
import { BrandLogo } from "@/components/ui/brand-logo";
import { forgotPassword } from "@/api/auth";
import "./workspace-login.css";
import MotionPage from "@/components/motion/MotionPage";
import AnimatedText from "@/components/motion/AnimatedText";
import HeroRays from "@/components/motion/HeroRays";
import StarButton from "@/components/motion/StarButton";

export type LoginRole = "admin" | "employee";

type Props = {
  role: LoginRole;
  pending: boolean;
  error?: string | null;
  onSubmit: (email: string, password: string, remember: boolean, role: LoginRole) => void;
};

export default function WorkspaceLogin({ role: initialRole, pending, error, onSubmit }: Props) {
  const tx = useAdminText();
  const [role, setRole] = useState(initialRole);
  const [submittedRole, setSubmittedRole] = useState(initialRole);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [dark, setDark] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [sendingReset, setSendingReset] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    try {
      setDark(localStorage.getItem("khaliduo-theme-v2") === "dark");
    } catch {
      /* storage is optional */
    }
  }, []);
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  async function requestReset() {
    if (role === "employee") {
      setNotice(tx("Contact your admin to reset your employee password."));
      return;
    }
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setNotice(tx("Enter your email address first."));
      return;
    }
    setSendingReset(true);
    try {
      await forgotPassword(email.trim());
      setCooldown(30);
      setNotice(tx("If the account exists, a password reset link was emailed."));
    } catch (err) {
      setNotice(err instanceof Error ? err.message : tx("Could not send reset email."));
    } finally {
      setSendingReset(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setNotice(null);
    setSubmittedRole(role);
    onSubmit(email.trim(), password, remember, role);
  }

  return (
    <MotionPage className="workspace-login" data-theme={dark ? "dark" : "light"}>
      <picture className="login-background" aria-hidden="true">
        <source media="(max-width: 767px)" srcSet="/login-reception-mobile.png" />
        <img src="/login-reception-desktop.png" alt="" />
      </picture>
      <div className="login-scrim" aria-hidden="true" />
      <HeroRays />
      <div className="login-layout">
        <header className="login-topbar">
          <a href={role === "admin" ? "/" : "/employee"}>
            <ArrowLeft aria-hidden="true" />
            {tx("Back to dashboard")}
          </a>
          {initialRole === "admin" && <AdminLanguageButton className="ms-auto text-white" />}
          <button
            type="button"
            className="login-theme"
            aria-pressed={dark}
            aria-label={dark ? tx("Switch to light mode") : tx("Switch to dark mode")}
            onClick={() => {
              setDark(!dark);
              try {
                localStorage.setItem("khaliduo-theme-v2", dark ? "light" : "dark");
              } catch {
                /* storage is optional */
              }
            }}
          >
            {dark ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
          </button>
        </header>
        <main className="login-main">
          <div className="login-content">
            <div className="login-brand" data-motion-reveal="">
              <span className="login-logo">
                <BrandLogo />
              </span>
              <span>
                <strong>KHALIDUO</strong>
                <small>{tx("TIME TRACKING SUITE")}</small>
              </span>
            </div>
            <div className="login-glass" data-motion-reveal="">
              <div className="login-card">
                <div className="login-roles" role="tablist" aria-label={tx("Sign in as")}>
                  <span
                    className="login-role-thumb"
                    aria-hidden="true"
                    style={{
                      transform:
                        role === "admin"
                          ? "translateX(0)"
                          : tx.rtl
                            ? "translateX(calc(-100% - 2px))"
                            : "translateX(calc(100% + 2px))",
                    }}
                  />
                  {(["admin", "employee"] as const).map((value) => (
                    <button
                      key={value}
                      id={`login-role-${value}`}
                      type="button"
                      role="tab"
                      aria-selected={role === value}
                      aria-controls="login-panel"
                      tabIndex={role === value ? 0 : -1}
                      disabled={pending}
                      onClick={() => {
                        setRole(value);
                        setNotice(null);
                      }}
                      onKeyDown={(event) => {
                        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                        event.preventDefault();
                        const next =
                          event.key === "Home"
                            ? "admin"
                            : event.key === "End"
                              ? "employee"
                              : role === "admin"
                                ? "employee"
                                : "admin";
                        setRole(next);
                        setNotice(null);
                        document.getElementById(`login-role-${next}`)?.focus();
                      }}
                    >
                      {value === "admin" ? (
                        <ShieldCheck aria-hidden="true" />
                      ) : (
                        <UserRoundCheck aria-hidden="true" />
                      )}
                      {value === "admin" ? tx("Admin") : tx("Employee")}
                    </button>
                  ))}
                </div>
                <div id="login-panel" role="tabpanel" aria-labelledby={`login-role-${role}`}>
                  <div key={role} className="login-role-copy">
                    <h1>
                      <AnimatedText text={tx("Sign in to your account")} />
                    </h1>
                    <p className="login-subtitle">
                      {role === "admin" ? (
                        <ShieldCheck aria-hidden="true" />
                      ) : (
                        <Clock3 aria-hidden="true" />
                      )}
                      {role === "admin"
                        ? tx("Enter your admin credentials to continue.")
                        : tx("Enter your employee credentials to open your shift.")}
                    </p>
                  </div>
                  <form onSubmit={submit}>
                    <div className="login-field">
                      <label htmlFor="auth-email">{tx("Email")}</label>
                      <div className="login-input-wrap">
                        <Mail aria-hidden="true" />
                        <input
                          id="auth-email"
                          name="email"
                          dir="ltr"
                          type="email"
                          autoComplete="username"
                          autoCapitalize="none"
                          placeholder="you@company.com"
                          value={email}
                          onChange={(event) => setEmail(event.target.value)}
                          required
                          disabled={pending}
                        />
                      </div>
                    </div>
                    <div className="login-field">
                      <div className="login-field-heading">
                        <label htmlFor="auth-password">{tx("Password")}</label>
                        <button
                          type="button"
                          onClick={() => void requestReset()}
                          disabled={pending || sendingReset || cooldown > 0}
                        >
                          {sendingReset
                            ? tx("Sending...")
                            : cooldown > 0
                              ? tx("Resend in {0}s", cooldown)
                              : tx("Forgot password?")}
                        </button>
                      </div>
                      <div className="login-input-wrap">
                        <LockKeyhole aria-hidden="true" />
                        <input
                          id="auth-password"
                          name="password"
                          type={showPassword ? "text" : "password"}
                          autoComplete="current-password"
                          placeholder={tx("Enter your password")}
                          value={password}
                          onChange={(event) => setPassword(event.target.value)}
                          required
                          disabled={pending}
                        />
                        <button
                          type="button"
                          className="login-password-toggle"
                          aria-label={showPassword ? tx("Hide password") : tx("Show password")}
                          aria-pressed={showPassword}
                          onClick={() => setShowPassword(!showPassword)}
                        >
                          {showPassword ? (
                            <EyeOff aria-hidden="true" />
                          ) : (
                            <Eye aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    </div>
                    {role === "admin" ? (
                      <label className="login-remember">
                        <input
                          name="remember"
                          type="checkbox"
                          checked={remember}
                          onChange={(event) => setRemember(event.target.checked)}
                          disabled={pending}
                        />
                        {tx("Remember me on this device")}
                      </label>
                    ) : (
                      <p className="login-session-note">
                        {tx("Your employee session stays signed in in this browser tab.")}
                      </p>
                    )}
                    {error && submittedRole === role && (
                      <p className="login-error" role="alert">
                        {error}
                      </p>
                    )}
                    {notice && (
                      <p className="login-notice" role="status">
                        {notice}
                      </p>
                    )}
                    <StarButton type="submit" className="login-submit" disabled={pending}>
                      {pending && (
                        <Loader2 className="motion-safe:animate-spin" aria-hidden="true" />
                      )}
                      {pending ? tx("Signing in...") : tx("Sign in")}
                    </StarButton>
                  </form>
                </div>
                <div className="login-download">
                  <a href="/download">
                    <Monitor aria-hidden="true" />
                    {tx("Download Khaliduo for Windows")}
                  </a>
                </div>
              </div>
            </div>
            <p className="login-caption">{tx("Khaliduo by Kent Consultancy")}</p>
          </div>
        </main>
        <footer className="login-footer">
          {tx("SECURED WORKSPACE ·")} {new Date().getFullYear()}
        </footer>
      </div>
    </MotionPage>
  );
}
