import crypto from "node:crypto";

import type { ResponseCookie } from "next/dist/compiled/@edge-runtime/cookies";

export type AuthTokenPurpose = "email_verification" | "password_reset";

export type SessionCookie = {
  name: string;
  value: string;
  options: Partial<ResponseCookie>;
};

const passwordAlgorithm = "pbkdf2_sha256";
const passwordIterations = 210_000;
const passwordKeyLength = 32;
const sessionMaxAgeSeconds = 60 * 60 * 24 * 30;

export function normalizeEmail(value: string) {
  const email = value.trim().toLowerCase();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("email_required");
  }

  return email;
}

export async function createPasswordHash(password: string) {
  assertPasswordPolicy(password);

  const salt = crypto.randomBytes(16).toString("base64url");
  const hash = await pbkdf2(password, salt, passwordIterations);

  return [
    passwordAlgorithm,
    String(passwordIterations),
    salt,
    hash.toString("base64url"),
  ].join("$");
}

export async function verifyPassword(password: string, storedHash: string) {
  const [algorithm, iterationsValue, salt, expectedHash] = storedHash.split("$");

  if (algorithm !== passwordAlgorithm || !iterationsValue || !salt || !expectedHash) {
    return false;
  }

  const iterations = Number(iterationsValue);

  if (!Number.isInteger(iterations) || iterations < 100_000) {
    return false;
  }

  const actualHash = (await pbkdf2(password, salt, iterations)).toString(
    "base64url",
  );

  return timingSafeStringEqual(actualHash, expectedHash);
}

export function assertPasswordPolicy(password: string) {
  if (password.length < 8) {
    throw new Error("password_too_short");
  }
}

export function createTokenPair(purpose: AuthTokenPurpose) {
  const prefix = purpose === "email_verification" ? "msh_verify" : "msh_reset";
  const rawToken = `${prefix}_${crypto.randomBytes(32).toString("base64url")}`;

  return {
    rawToken,
    tokenHash: hashToken(rawToken),
  };
}

export function hashToken(rawToken: string) {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function createSessionCookie(rawSessionToken: string): SessionCookie {
  return {
    name: "msh_session",
    value: rawSessionToken,
    options: {
      httpOnly: true,
      maxAge: sessionMaxAgeSeconds,
      path: "/",
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
    },
  };
}

export function createExpiredSessionCookie(): SessionCookie {
  return {
    name: "msh_session",
    value: "",
    options: {
      httpOnly: true,
      maxAge: 0,
      path: "/",
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
    },
  };
}

function pbkdf2(password: string, salt: string, iterations: number) {
  return new Promise<Buffer>((resolve, reject) => {
    crypto.pbkdf2(
      password,
      salt,
      iterations,
      passwordKeyLength,
      "sha256",
      (error, derivedKey) => {
        if (error) {
          reject(error);
          return;
        }

        resolve(derivedKey);
      },
    );
  });
}

function timingSafeStringEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);

  return left.length === right.length && crypto.timingSafeEqual(left, right);
}
