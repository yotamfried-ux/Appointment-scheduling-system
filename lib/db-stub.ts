/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Thin stub replacing @supabase/supabase-js and @supabase/ssr.
 * Runtime database/auth calls fail loudly with NOT_MIGRATED until wired to Cloud SQL (tori_db).
 */

export type EmailOtpType =
  | "signup"
  | "invite"
  | "magiclink"
  | "recovery"
  | "email_change"
  | "email";

export interface DbError {
  message: string;
  code?: string;
  details?: string;
  hint?: string;
  status?: number;
}

export interface DbResult<T = any> {
  data: T;
  error: DbError | null;
  count?: number | null;
  status?: number;
  statusText?: string;
}

export interface DbQueryBuilder<T = any[]> extends PromiseLike<DbResult<T | null>> {
  select: (...args: any[]) => DbQueryBuilder<any[]>;
  insert: (...args: any[]) => DbQueryBuilder<any[]>;
  update: (...args: any[]) => DbQueryBuilder<any[]>;
  upsert: (...args: any[]) => DbQueryBuilder<any[]>;
  delete: (...args: any[]) => DbQueryBuilder<any[]>;
  eq: (...args: any[]) => DbQueryBuilder<T>;
  neq: (...args: any[]) => DbQueryBuilder<T>;
  gt: (...args: any[]) => DbQueryBuilder<T>;
  gte: (...args: any[]) => DbQueryBuilder<T>;
  lt: (...args: any[]) => DbQueryBuilder<T>;
  lte: (...args: any[]) => DbQueryBuilder<T>;
  like: (...args: any[]) => DbQueryBuilder<T>;
  ilike: (...args: any[]) => DbQueryBuilder<T>;
  is: (...args: any[]) => DbQueryBuilder<T>;
  in: (...args: any[]) => DbQueryBuilder<T>;
  contains: (...args: any[]) => DbQueryBuilder<T>;
  containedBy: (...args: any[]) => DbQueryBuilder<T>;
  overlaps: (...args: any[]) => DbQueryBuilder<T>;
  not: (...args: any[]) => DbQueryBuilder<T>;
  or: (...args: any[]) => DbQueryBuilder<T>;
  filter: (...args: any[]) => DbQueryBuilder<T>;
  match: (...args: any[]) => DbQueryBuilder<T>;
  order: (...args: any[]) => DbQueryBuilder<T>;
  limit: (...args: any[]) => DbQueryBuilder<T>;
  range: (...args: any[]) => DbQueryBuilder<T>;
  abortSignal: (signal: AbortSignal) => DbQueryBuilder<T>;
  single: () => Promise<DbResult<any>>;
  maybeSingle: () => Promise<DbResult<any>>;
  csv: () => Promise<DbResult<string>>;
  returns: <R = any>() => DbQueryBuilder<R>;
}

export interface SupabaseClient {
  from: (relation: string) => DbQueryBuilder<any[]>;
  schema: (schema: string) => SupabaseClient;
  rpc: (fn: string, params?: Record<string, any>, options?: Record<string, any>) => DbQueryBuilder<any>;
  auth: {
    getUser: (...args: any[]) => Promise<{ data: { user: ({ id: string; email?: string; factors?: any[]; [key: string]: any } | null) }; error: DbError | null }>;
    getClaims: (...args: any[]) => Promise<{ data: { claims: any } | null; error: DbError | null }>;
    getSession: (...args: any[]) => Promise<{ data: { session: any }; error: DbError | null }>;
    signInWithPassword: (...args: any[]) => Promise<DbResult<any>>;
    signInWithOtp: (...args: any[]) => Promise<DbResult<any>>;
    signUp: (...args: any[]) => Promise<DbResult<any>>;
    signOut: (...args: any[]) => Promise<{ error: DbError | null }>;
    verifyOtp: (...args: any[]) => Promise<DbResult<any>>;
    resetPasswordForEmail: (...args: any[]) => Promise<DbResult<any>>;
    updateUser: (...args: any[]) => Promise<DbResult<any>>;
    exchangeCodeForSession: (...args: any[]) => Promise<DbResult<any>>;
    refreshSession: (...args: any[]) => Promise<DbResult<any>>;
    resend: (...args: any[]) => Promise<DbResult<any>>;
    mfa: {
      listFactors: (...args: any[]) => Promise<DbResult<{ all: any[]; totp: any[]; phone: any[] } | null>>;
      enroll: (...args: any[]) => Promise<DbResult<any>>;
      challenge: (...args: any[]) => Promise<DbResult<any>>;
      verify: (...args: any[]) => Promise<DbResult<any>>;
      challengeAndVerify: (...args: any[]) => Promise<DbResult<any>>;
      unenroll: (...args: any[]) => Promise<DbResult<any>>;
      getAuthenticatorAssuranceLevel: (...args: any[]) => Promise<DbResult<any>>;
    };
    admin: {
      createUser: (...args: any[]) => Promise<DbResult<any>>;
      deleteUser: (...args: any[]) => Promise<DbResult<any>>;
      getUserById: (...args: any[]) => Promise<DbResult<any>>;
      listUsers: (...args: any[]) => Promise<DbResult<{ users: any[] }>>;
      updateUserById: (...args: any[]) => Promise<DbResult<any>>;
      generateLink: (...args: any[]) => Promise<DbResult<any>>;
    };
  };
  storage: {
    from: (bucket: string) => Record<string, (...args: any[]) => Promise<DbResult<any>>>;
  };
}

export function notMigratedError(context: string): Error {
  return new Error(
    `NOT_MIGRATED: ${context} requires migration from Supabase to Google Cloud SQL (tori_db).`,
  );
}

export function createNotMigratedClient(..._args: any[]): SupabaseClient {
  const context = typeof _args[0] === "string" ? _args[0] : "database client";
  const fail = () => {
    throw notMigratedError(context);
  };
  return new Proxy({} as SupabaseClient, {
    get(_target, prop) {
      if (prop === "then") return undefined;
      return fail;
    },
  });
}
