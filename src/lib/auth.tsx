import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { supabase, backendOn } from "./supabase";
import { extraRoutes, loadMyModules, onModules } from "./access";
import ChangePassword from "../pages/ChangePassword";
import MfaChallenge from "../pages/MfaChallenge";
import { Navigate, useLocation } from "react-router-dom";
import { BrandLoader } from "../components/BrandLoader";

// SRS §1.2 role model. Demo-only auth: replace with real session/MFA service.
export type RoleKey = "admin" | "reception" | "colour" | "designer" | "printing" | "qc" | "accounts";

export const ROLES: Record<RoleKey, { label: string; user: string; email: string; dept: string; nav: string[] }> = {
  admin: { label: "Admin", user: "Admin", email: "admin@albumpro.com", dept: "Head Office", nav: ["/", "/attendance", "/catalog", "/orders", "/customers", "/pipeline", "/colour-grading", "/designing", "/printing", "/labs", "/qc", "/delivery", "/payments", "/expenses", "/invoices", "/reports", "/masters", "/users", "/settings", "/notifications", "/control", "/audit", "/files"] },
  reception: { label: "Reception", user: "Priya N", email: "priya@albumpro.com", dept: "Reception", nav: ["/", "/attendance", "/orders", "/customers", "/labs", "/delivery", "/payments", "/notifications", "/files"] },
  colour: { label: "Colour Grading", user: "Karthik V", email: "karthik@albumpro.com", dept: "Colour Grading", nav: ["/", "/attendance", "/my-jobs", "/colour-grading"] },
  designer: { label: "Designing", user: "Ramesh Kumar", email: "ramesh@albumpro.com", dept: "Designing", nav: ["/", "/attendance", "/my-jobs", "/designing"] },
  printing: { label: "Printing", user: "Manjunath P", email: "manjunath@albumpro.com", dept: "Printing", nav: ["/", "/attendance", "/printing", "/labs"] },
  qc: { label: "QC", user: "Divya S", email: "divya@albumpro.com", dept: "Quality Control", nav: ["/", "/attendance", "/qc", "/delivery"] },
  accounts: { label: "Accounts", user: "Suresh B", email: "suresh@albumpro.com", dept: "Accounts", nav: ["/", "/attendance", "/payments", "/expenses", "/invoices", "/reports", "/labs"] },
};

export interface AuthResult { ok: boolean; error?: string; needsConfirmation?: boolean }
interface Auth {
  role: RoleKey | null; user: string; email: string; loading: boolean; backend: boolean; mustChangePassword: boolean; mfaPending: boolean;
  verifyMfa: (code: string) => Promise<AuthResult>;
  finishPasswordChange: (newPassword: string) => Promise<AuthResult>;
  login: (r: RoleKey) => void;                                       // demo mode only
  signIn: (email: string, password: string) => Promise<AuthResult>;  // Supabase
  signUp: (email: string, password: string) => Promise<AuthResult>;  // Supabase (only invited emails receive a profile)
  resetPassword: (email: string) => Promise<AuthResult>;
  logout: () => void;
}
const Ctx = createContext<Auth>(null!);
const KEY = "albumpro.role";

/** The pages a user may open: their role's, plus the routes of any extra modules the admin gave them. */
export const navOf = (r: RoleKey) => [...new Set([...ROLES[r].nav, ...extraRoutes()])];
const mirror = (r: RoleKey | null, name = "") => {      // other modules (audit, engine) read the actor from localStorage
  try { if (r) { localStorage.setItem(KEY, r); localStorage.setItem("albumpro.actor", name); } else { localStorage.removeItem(KEY); localStorage.removeItem("albumpro.actor"); } } catch { /* ignore */ }
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const [role, setRole] = useState<RoleKey | null>(() => {
    if (backendOn) return null;
    try { const v = localStorage.getItem(KEY) as RoleKey | null; return v && v in ROLES ? v : null; } catch { return null; }
  });
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [modTick, bump] = useState(0); void modTick;
  useEffect(() => onModules(() => bump((x) => x + 1)), []);                       // extra modules loaded → menus and pages update
  useEffect(() => { if (!backendOn && role) void loadMyModules(ROLES[role].email); }, [role]);
  const [loading, setLoading] = useState(backendOn);
  const [mustChange, setMustChange] = useState(false);
  const [mfaFactor, setMfaFactor] = useState<string | null>(null);      // set while the password step is done but the authenticator code is not

  // Supabase: load the signed-in user's profile (role comes from the database, never from the browser).
  useEffect(() => {
    if (!supabase) return;
    const sb = supabase;
    let alive = true;
    void import("./db");                                          // fetch the data layer while the session is checked, not after
    let pending: { uid: string | null; p: Promise<void> } | null = null;
    const loadOnce = (uid: string | null) => {                     // getSession and the auth listener both fire at start-up: load once
      if (pending && pending.uid === uid) return pending.p;
      const p = load(uid).finally(() => { if (pending?.p === p) pending = null; });
      pending = { uid, p }; return p;
    };
    const load = async (uid: string | null) => {
      if (!uid) { if (alive) { setRole(null); setName(""); setEmail(""); mirror(null); setLoading(false); } return; }
      // two-step login: with a verified authenticator factor, a password-only session must enter the code before anything loads
      const aal = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
      if (aal.data && aal.data.nextLevel === "aal2" && aal.data.currentLevel !== "aal2") {
        const { data: f } = await sb.auth.mfa.listFactors();
        const factor = f?.totp?.find((x) => x.status === "verified");
        if (alive && factor) { setMfaFactor(factor.id); setRole(null); mirror(null); setLoading(false); return; }
      }
      if (alive) setMfaFactor(null);
      // the profile and the data load together (row-level security returns nothing to someone who is not active staff)
      const hydrating = import("./db").then(({ hydrateAll }) => hydrateAll());
      hydrating.catch(() => undefined);
      const { data } = await sb.from("profiles").select("full_name,email,role,active,must_change_password").eq("id", uid).maybeSingle();
      if (!alive) return;
      if (data && data.active && data.role in ROLES) {
        setRole(data.role as RoleKey); setName(data.full_name); setEmail(data.email ?? ""); setMustChange(!!data.must_change_password); mirror(data.role as RoleKey, data.full_name);
        await loadMyModules(uid);                                  // extra modules the admin gave this user (0057)
        await hydrating;                                           // customers, orders… for this user's role
        void import("./db").then(({ startLive }) => startLive());   // then keep it live: other people's changes show without a reload
      }
      else { setRole(null); mirror(null); void import("./db").then(({ stopLive }) => stopLive()); }                       // signed in but not an invited/active staff member → no access
      setLoading(false);
    };
    sb.auth.getSession().then(({ data }) => loadOnce(data.session?.user.id ?? null));
    const { data: sub } = sb.auth.onAuthStateChange((event, session) => {
      if (event === "TOKEN_REFRESHED") return;                    // an hourly token refresh must not reload everything
      setTimeout(() => loadOnce(session?.user.id ?? null), 0);
    });
    return () => { alive = false; sub.subscription.unsubscribe(); };
  }, []);

  const login = (r: RoleKey) => { mirror(r, ROLES[r].user); void loadMyModules(ROLES[r].email); setRole(r); };
  const signIn: Auth["signIn"] = async (e, p) => {
    if (!supabase) return { ok: false, error: "Backend is not configured" };
    const { error } = await supabase.auth.signInWithPassword({ email: e.trim().toLowerCase(), password: p });
    return error ? { ok: false, error: error.message } : { ok: true };
  };
  const signUp: Auth["signUp"] = async (e, p) => {
    if (!supabase) return { ok: false, error: "Backend is not configured" };
    const { data, error } = await supabase.auth.signUp({ email: e.trim().toLowerCase(), password: p });
    if (error) return { ok: false, error: error.message };
    return { ok: true, needsConfirmation: !data.session };
  };
  const resetPassword: Auth["resetPassword"] = async (e) => {
    if (!supabase) return { ok: true };
    const { error } = await supabase.auth.resetPasswordForEmail(e.trim().toLowerCase(), { redirectTo: `${location.origin}/login` });
    return error ? { ok: false, error: error.message } : { ok: true };
  };
  const finishPasswordChange: Auth["finishPasswordChange"] = async (pw) => {
    if (!supabase) return { ok: false, error: "Backend is not configured" };
    const { error } = await supabase.auth.updateUser({ password: pw });
    if (error) return { ok: false, error: error.message };
    const { error: e2 } = await supabase.rpc("complete_password_change");
    if (e2) return { ok: false, error: e2.message };
    setMustChange(false);
    const { hydrateAll } = await import("./db"); await hydrateAll();
    return { ok: true };
  };
  const verifyMfa: Auth["verifyMfa"] = async (code) => {
    if (!supabase || !mfaFactor) return { ok: false, error: "No verification is pending" };
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: mfaFactor, code });
    return error ? { ok: false, error: /invalid|expired/i.test(error.message) ? "That code is not valid. Check the app and try again." : error.message } : { ok: true };
  };
  const logout = () => { setMfaFactor(null); mirror(null); setRole(null); if (supabase) { void import("./db").then(({ stopLive }) => stopLive()); void supabase.auth.signOut(); } };

  return <Ctx.Provider value={{ role, user: backendOn ? name : role ? ROLES[role].user : "", email: backendOn ? email : role ? ROLES[role].email : "", loading, backend: backendOn, mustChangePassword: backendOn && mustChange, mfaPending: backendOn && !!mfaFactor, verifyMfa, finishPasswordChange, login, signIn, signUp, resetPassword, logout }}>{children}</Ctx.Provider>;
}
export const useAuth = () => useContext(Ctx);

/** Redirects to /login when signed out, and to "/" when the role may not open the path. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { role, loading, mustChangePassword, mfaPending } = useAuth();
  const { pathname } = useLocation();
  if (loading) return <BrandLoader text="Checking your session" />;
  if (mfaPending) return <MfaChallenge />;
  if (!role) return <Navigate to="/login" replace state={{ from: pathname }} />;
  if (mustChangePassword) return <ChangePassword />;
  const base = "/" + (pathname.split("/")[1] ?? "");
  const ordersLike = base === "/design-orders" || base === "/printing-orders" || pathname.startsWith("/orders/");   // the order lists by type follow the Orders permission
  const nav = navOf(role);
  const allowed = pathname === "/account" || nav.includes(base) || ordersLike && nav.includes("/orders");
  if (!allowed && pathname !== "/") return <Navigate to="/" replace />;
  return <>{children}</>;
}
