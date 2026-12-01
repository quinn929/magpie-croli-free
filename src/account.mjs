import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { croliUserAgent } from "./ua.mjs";

export const CROLI_USERINFO_URL = "https://clerk.croli.net/oauth/userinfo";
export const CROLI_TOKEN_URL = "https://clerk.croli.net/oauth/token";
export const CROLI_AUTHORIZE_URL = "https://clerk.croli.net/oauth/authorize";
export const CROLI_CREDITS_BALANCE_URL =
  "https://ds.croli.net/credits/v1/account/balance";

// Clerk 的公开 OAuth 客户端 id。优先使用 JWT 里的 client_id；这里只是旧 token
// 没有该字段时的兜底，和 Croli 官方插件使用的公开客户端一致。
export const DEFAULT_CLERK_CLIENT_ID = "znV4SkcUsY1AektQ";
const REFRESH_WINDOW_MS = 6 * 60 * 60 * 1000;

function secret(value) {
  const text = String(value ?? "").trim();
  return text && text.length <= 4096 && !/[\u0000-\u001f\u007f]/.test(text) ? text : "";
}

export function decodeJwtPayload(token) {
  try {
    const part = String(token).split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const data = JSON.parse(Buffer.from(part, "base64").toString("utf8"));
    return data && typeof data === "object" ? data : null;
  } catch {
    return null;
  }
}

export function jwtSub(token) {
  return secret(decodeJwtPayload(token)?.sub);
}

export function jwtExpiresAt(token) {
  const exp = Number(decodeJwtPayload(token)?.exp);
  return Number.isFinite(exp) && exp > 0 ? exp * 1000 : 0;
}

export function croliAccountLabel(uid, fallback = "") {
  const id = secret(uid);
  if (!id) return secret(fallback);
  return `Croli · ${id.slice(-6)}`;
}

function croliAuthDirs(options = {}) {
  if (options.croliDataDir) return [options.croliDataDir];

  const env = options.env ?? process.env;
  const dirs = [];
  if (env.CROLI_DATA_DIR) dirs.push(env.CROLI_DATA_DIR);
  if (env.APPDATA) {
    dirs.push(path.join(env.APPDATA, "croli"));
    dirs.push(path.join(env.APPDATA, "Croli"));
    dirs.push(path.join(env.APPDATA, "app.croli"));
  }
  if (env.LOCALAPPDATA) {
    dirs.push(path.join(env.LOCALAPPDATA, "app.croli"));
  }
  dirs.push(path.join(os.homedir(), ".config", "croli"));
  dirs.push(path.join(os.homedir(), ".config", "Croli"));
  if (process.platform === "darwin") {
    dirs.push(path.join(os.homedir(), "Library", "Application Support", "Croli"));
  }
  return [...new Set(dirs.filter(Boolean))];
}

export function croliAuthFiles(options = {}) {
  const env = options.env ?? process.env;
  if (options.authFile) return [options.authFile];
  if (env.CROLI_AUTH_FILE) return [env.CROLI_AUTH_FILE];
  return croliAuthDirs(options).map((dir) => path.join(dir, "auth.json"));
}

export function readCroliAuthDocument(options = {}) {
  for (const file of croliAuthFiles(options)) {
    try {
      const document = JSON.parse(fs.readFileSync(file, "utf8"));
      if (!document || typeof document !== "object") continue;
      if (!secret(document.access_token)) continue;
      return { document, file };
    } catch {
      // 未登录或文件不存在；继续检查下一个候选路径。
    }
  }
  return null;
}

function accountFromDocument(document) {
  const accessToken = secret(document?.access_token);
  const uid = jwtSub(accessToken);
  if (!accessToken || !uid) return null;

  const expiresAt =
    Number(document?.expires_at) > 0
      ? Number(document.expires_at) * 1000
      : jwtExpiresAt(accessToken);
  return {
    uid,
    accountId: "",
    accessToken,
    refreshToken: secret(document?.refresh_token),
    expiresAt,
    metadata: {
      croliUserId: uid,
      croliAccessToken: accessToken,
      ...(expiresAt
        ? { croliExpiresAt: new Date(expiresAt).toISOString() }
        : {}),
    },
  };
}

export function accountFromAuth(auth) {
  const metadata =
    auth?.metadata && typeof auth.metadata === "object" ? auth.metadata : {};
  const accessToken = secret(metadata.croliAccessToken);
  const uid = secret(metadata.croliUserId) || secret(auth?.uid) || jwtSub(accessToken);
  if (!uid) return null;

  const expiresAt =
    Date.parse(metadata.croliExpiresAt || "") || jwtExpiresAt(accessToken);
  return {
    uid,
    accountId: secret(metadata.accountLabel) || secret(metadata.email),
    accessToken,
    refreshToken: secret(auth?.refresh),
    expiresAt,
    metadata,
  };
}

function withProfile(account, info) {
  if (!account) return null;
  const infoUserId = secret(info?.userId || info?.user_id);
  if (infoUserId && infoUserId !== account.uid) return account;

  const email = secret(info?.email) || secret(info?.email_address);
  const name = secret(info?.name);
  const accountId =
    email || name || account.accountId || croliAccountLabel(account.uid);
  return {
    ...account,
    accountId,
    metadata: {
      ...account.metadata,
      ...(email ? { email } : {}),
      ...(name ? { accountName: name } : {}),
      accountLabel: accountId,
    },
  };
}

export async function fetchCroliUserInfo(accessToken, options = {}) {
  const token = secret(accessToken);
  if (!token) throw new Error("Croli 登录态没有 access token");
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") throw new Error("当前环境没有 fetch");

  const response = await fetchImpl(CROLI_USERINFO_URL, {
    method: "GET",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/json",
      "user-agent": croliUserAgent(options.env),
    },
    signal: AbortSignal.timeout(options.timeoutMs ?? 5000),
  });
  if (!response.ok) {
    throw new Error(`Croli 账户资料接口 HTTP ${response.status}`);
  }
  const data = await response.json();
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Croli 账户资料接口没有返回有效 JSON");
  }
  return data;
}

export async function fetchCredits(accessToken, options = {}) {
  const token = secret(accessToken);
  if (!token) throw new Error("Croli 登录态没有 access token");
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") throw new Error("当前环境没有 fetch");

  const response = await fetchImpl(CROLI_CREDITS_BALANCE_URL, {
    method: "GET",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/json",
      "user-agent": croliUserAgent(options.env),
    },
    signal: AbortSignal.timeout(options.timeoutMs ?? 10000),
  });
  if (!response.ok) {
    const error = new Error(`Croli 积分接口 HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  const data = await response.json();
  const balance = Number(data?.balance);
  if (!Number.isFinite(balance)) {
    throw new Error("Croli 积分接口缺少有效 balance");
  }

  const trial =
    data?.trial && typeof data.trial === "object" && data.trial.active === true
      ? {
          active: true,
          dailyLimit: Number(data.trial.dailyLimitCredits),
          used: Number(data.trial.usedCredits),
          remaining: Number(data.trial.remainingCredits),
          nextResetAt: data.trial.nextResetAt,
          endsAt: data.trial.endsAt,
        }
      : null;
  return { balance, trial };
}

function persistAuthDocument(file, document, update) {
  if (!file) return false;
  let current;
  try {
    current = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return false;
  }
  const currentSub = jwtSub(current?.access_token);
  const nextSub = jwtSub(update.accessToken);
  if (!currentSub || !nextSub || currentSub !== nextSub) return false;

  const temp = `${file}.magpie-${process.pid}-${Date.now()}.tmp`;
  try {
    fs.writeFileSync(
      temp,
      JSON.stringify(
        {
          ...document,
          access_token: update.accessToken,
          refresh_token: update.refreshToken || document.refresh_token,
          expires_at: Math.floor(update.expiresAt / 1000),
        },
        null,
        2,
      ),
      { mode: 0o600 },
    );
    fs.renameSync(temp, file);
    return true;
  } catch {
    try {
      fs.rmSync(temp, { force: true });
    } catch {
      void 0;
    }
    return false;
  }
}

async function exchangeRefreshToken(refreshToken, accessToken, options = {}) {
  const token = secret(refreshToken);
  if (!token) throw new Error("Croli 登录态没有 refresh token");
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const clientId =
    secret(decodeJwtPayload(accessToken)?.client_id) ||
    secret(options.clientId) ||
    DEFAULT_CLERK_CLIENT_ID;

  const response = await fetchImpl(CROLI_TOKEN_URL, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/x-www-form-urlencoded",
      "user-agent": croliUserAgent(options.env),
    },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: token,
    }).toString(),
    signal: AbortSignal.timeout(options.timeoutMs ?? 15000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(
      data?.error_description || data?.error || `Croli 登录续期 HTTP ${response.status}`,
    );
    error.status = response.status;
    error.code = data?.error;
    throw error;
  }

  const access = secret(data?.access_token);
  const expiresIn = Number(data?.expires_in);
  if (!access || !Number.isFinite(expiresIn) || expiresIn <= 0) {
    throw new Error("Croli 登录续期响应缺少 access_token 或 expires_in");
  }
  return {
    accessToken: access,
    refreshToken: secret(data?.refresh_token) || token,
    expiresAt: (options.now ?? Date.now()) + expiresIn * 1000,
  };
}

/**
 * 导入时读取本机当前登录账号。登录态过期时会先续期；读不到续期结果就保留
 * 旧 token，让调用方仍可使用本地路由，只是积分查询会显示未登录。
 */
export async function resolveCroliAccount(options = {}) {
  const found = readCroliAuthDocument(options);
  if (!found) return null;

  let account = accountFromDocument(found.document);
  if (!account) return null;

  if (
    account.refreshToken &&
    account.expiresAt > 0 &&
    account.expiresAt <= (options.now ?? Date.now()) + 60_000
  ) {
    try {
      const refreshed = await refreshCroliAccount(
        {
          uid: account.uid,
          refresh: account.refreshToken,
          metadata: account.metadata,
        },
        options,
      );
      if (refreshed) account = refreshed;
    } catch {
      // 续期失败不阻塞本地路由导入；积分查询会单独报错。
    }
  }

  try {
    const info = await fetchCroliUserInfo(account.accessToken, options);
    account = withProfile(account, info);
  } catch {
    // 账户资料只影响显示名，不影响聊天和本地路由。
  }
  return account;
}

/**
 * Magpie auth.refresh 的账户部分：优先复用官方客户端刚续过的 token，
 * 否则用 refresh_token 换新会话；只在 auth.json 仍属于同一账号时写回。
 */
export async function refreshCroliAccount(auth, options = {}) {
  const now = options.now ?? Date.now();
  const existing = accountFromAuth(auth);
  if (!existing?.uid) return null;

  const found = readCroliAuthDocument(options);
  const desktop =
    found && jwtSub(found.document.access_token) === existing.uid
      ? accountFromDocument(found.document)
      : null;

  // 官方客户端可能已经先续过。它的 access token 更新且未过期时直接采用，
  // 不再消耗一次性的 refresh_token。
  if (
    desktop?.accessToken &&
    desktop.accessToken !== existing.accessToken &&
    desktop.expiresAt > now + 60_000
  ) {
    try {
      const info = await fetchCroliUserInfo(desktop.accessToken, options);
      return withProfile(desktop, info);
    } catch {
      return desktop;
    }
  }

  // 还有 6 小时以上有效期时不主动轮换，避免 Magpie 提前调用 refresh 造成抖动。
  if (existing.expiresAt > now + REFRESH_WINDOW_MS) {
    try {
      const info = await fetchCroliUserInfo(existing.accessToken, options);
      return withProfile(existing, info);
    } catch {
      return existing;
    }
  }

  const preferredRefresh =
    desktop?.refreshToken && desktop.refreshToken !== existing.refreshToken
      ? desktop.refreshToken
      : existing.refreshToken;
  if (!preferredRefresh) {
    throw new Error("Croli 登录态没有 refresh token，请重新登录这个账号");
  }

  let renewed;
  try {
    renewed = await exchangeRefreshToken(
      preferredRefresh,
      existing.accessToken,
      { ...options, now },
    );
  } catch (error) {
    // 官方客户端刚轮换过时，旧 refresh token 会 invalid_grant；改用文件里的新值重试一次。
    if (
      error?.code === "invalid_grant" &&
      desktop?.refreshToken &&
      desktop.refreshToken !== preferredRefresh
    ) {
      renewed = await exchangeRefreshToken(
        desktop.refreshToken,
        existing.accessToken,
        { ...options, now },
      );
    } else {
      throw error;
    }
  }

  if (jwtSub(renewed.accessToken) !== existing.uid) {
    throw new Error("Croli 续期返回了其他账号的登录态");
  }

  if (found && desktop) {
    persistAuthDocument(found.file, found.document, renewed);
  }

  let account = {
    ...existing,
    accessToken: renewed.accessToken,
    refreshToken: renewed.refreshToken,
    expiresAt: renewed.expiresAt,
    metadata: {
      ...existing.metadata,
      croliAccessToken: renewed.accessToken,
      croliExpiresAt: new Date(renewed.expiresAt).toISOString(),
    },
  };
  try {
    const info = await fetchCroliUserInfo(account.accessToken, options);
    account = withProfile(account, info);
  } catch {
    // 资料接口失败不影响续期。
  }
  return account;
}

