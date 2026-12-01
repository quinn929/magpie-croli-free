import { createHash } from "node:crypto";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

function asText(value) {
  return typeof value === "string" ? value.trim() : "";
}

export function isLoopbackURL(value) {
  try {
    const url = new URL(asText(value));
    return (url.protocol === "http:" || url.protocol === "https:") && LOOPBACK_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

export function normalizeBaseURL(value) {
  const text = asText(value);
  if (!text) throw new Error("本地接口地址不能为空");

  const url = new URL(text);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("本地接口地址必须使用 http:// 或 https://");
  }
  if (!LOOPBACK_HOSTS.has(url.hostname)) {
    throw new Error("为保护 API Key，只允许连接 localhost、127.0.0.1 或 ::1");
  }
  if (url.username || url.password) {
    throw new Error("本地接口地址不能包含用户名或密码");
  }
  if (url.search || url.hash) {
    throw new Error("本地接口地址不能包含查询参数或片段");
  }

  url.pathname = url.pathname
    .replace(/\/+$/, "")
    .replace(/\/(?:chat\/completions|responses|models)$/i, "");
  if (!url.pathname) url.pathname = "/";

  return url.toString().replace(/\/+$/, "");
}

function cleanKey(value) {
  const key = asText(value);
  if (!key) return "";
  if (key.length < 8 || key.length > 4096 || /[\r\n]/.test(key)) return "";
  return key;
}

export function makeConnection(baseURL, apiKey, source = "manual") {
  return {
    baseURL: normalizeBaseURL(baseURL),
    apiKey: cleanKey(apiKey),
    source,
  };
}

export function parseConnection(input, fallbackBaseURL = "") {
  if (input && typeof input === "object") {
    return makeConnection(
      input.baseURL ?? input.baseUrl ?? input.url ?? input.endpoint ?? fallbackBaseURL,
      input.apiKey ?? input.api_key ?? input.key ?? input.token,
      input.source ?? "manual",
    );
  }

  const text = asText(input);
  if (!text) throw new Error("请粘贴本地接口地址和 API Key");

  if (text.startsWith("{")) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error("连接信息不是有效 JSON");
    }
    return parseConnection(parsed, fallbackBaseURL);
  }

  const labelledURL = /(?:base_?url|endpoint)\s*=\s*(\S+)/i.exec(text);
  const labelledKey = /(?:api_?key|key|token)\s*=\s*(\S+)/i.exec(text);
  if (labelledURL || labelledKey) {
    return makeConnection(labelledURL?.[1] ?? fallbackBaseURL, labelledKey?.[1], "manual");
  }

  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length >= 2) {
    return makeConnection(lines[0], lines.slice(1).join(""), "manual");
  }

  const pipe = text.split("|").map((part) => part.trim());
  if (pipe.length >= 2) {
    return makeConnection(pipe[0], pipe.slice(1).join("|"), "manual");
  }

  if (fallbackBaseURL && cleanKey(text)) {
    return makeConnection(fallbackBaseURL, text, "manual");
  }

  throw new Error("格式应为：本地接口地址 | API Key");
}

export function connectionFromAuth(auth, fallbackBaseURL = "") {
  if (!auth) return null;

  const baseURL =
    auth.metadata?.baseURL ??
    auth.metadata?.baseUrl ??
    auth.baseURL ??
    auth.baseUrl ??
    auth.endpoint ??
    fallbackBaseURL;
  const apiKey =
    auth.metadata?.apiKey ??
    auth.access ??
    auth.apiKey ??
    auth.key;

  if (!baseURL || !apiKey) return null;

  try {
    return parseConnection({
      baseURL,
      apiKey,
      source: "magpie-auth",
    });
  } catch {
    return null;
  }
}

function identityText(value) {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * 没有 Croli 账户 JWT 时的稳定身份：只对连接本身做指纹，
 * 不把本地路由 token 写进 uid，也避免所有手动连接都合并成同一个账号。
 */
function connectionUid(connection) {
  const digest = createHash("sha256")
    .update(`${connection.baseURL}\n${connection.apiKey}`)
    .digest("hex")
    .slice(0, 16);
  return `local-${digest}`;
}

export function authSuccess(connection, existing = {}, account = {}) {
  const uid = identityText(account.uid) || connectionUid(connection);
  const accountId = identityText(account.accountId);
  const refresh = identityText(account.refreshToken) || identityText(existing.refresh);
  const expiresAt = Number(account.expiresAt);
  return {
    type: "success",
    access: connection.apiKey,
    refresh,
    expires:
      Number.isFinite(expiresAt) && expiresAt > 0
        ? expiresAt
        : Date.now() + 365 * 24 * 60 * 60 * 1000,
    ...(accountId ? { accountId } : {}),
    uid,
    metadata: {
      ...(existing.metadata ?? {}),
      ...(account.metadata ?? {}),
      baseURL: connection.baseURL,
      source: connection.source,
    },
  };
}
