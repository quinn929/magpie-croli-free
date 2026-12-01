import {
  accountAuthSuccess,
  authSuccess,
  connectionFromAuth,
  parseConnection,
} from "./src/connection.mjs";
import {
  accountFromAuth,
  croliAccountLabel,
  fetchCredits,
  refreshCroliAccount,
  resolveCroliAccount,
} from "./src/account.mjs";
import {
  probeConnection,
  readProcessCandidates,
  resolveConnection,
} from "./src/discovery.mjs";
import { startCroliOAuth } from "./src/oauth.mjs";

const PROVIDER = "croli-free";
const PROVIDER_NAME = "Croli 免费路由 Croli Free";
const DEFAULT_BASE = "http://127.0.0.1:18616/v1";
const SDK = "@ai-sdk/openai-compatible";

const STABLE_MODELS = [
  ["gpt-6.1-sol", "GPT-6.1 Sol", 200000, 64000],
  ["claude-opus-5.5", "Claude Opus 5.5", 200000, 64000],
  ["gpt-5.6-sol", "GPT-5.6 Sol", 200000, 64000],
  ["claude-sonnet-5-5", "Claude Sonnet 5.5", 200000, 64000],
  ["DeepSeek-V4.1-Flash", "DeepSeek V4.1 Flash", 200000, 64000],
];

const MODEL_ORDER = new Map(STABLE_MODELS.map(([id], index) => [id, index]));

function modelInfo(id, name, context = 200000, output = 64000) {
  return {
    id,
    name,
    api: { id, url: DEFAULT_BASE, npm: SDK },
    status: "active",
    limit: { context, output },
    modalities: { input: ["text", "image"], output: ["text"] },
    capabilities: {
      temperature: true,
      reasoning: true,
      toolcall: true,
      attachment: true,
      input: { text: true, image: true, audio: false, video: false, pdf: false },
      output: { text: true },
    },
    variants: {},
  };
}

function staticModels() {
  return Object.fromEntries(
    STABLE_MODELS.map(([id, name, context, output]) => [
      id,
      modelInfo(id, name, context, output),
    ]),
  );
}

function modelName(id) {
  return STABLE_MODELS.find(([slug]) => slug === id)?.[1] ?? id;
}

function isoTime(value) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return undefined;
  const time = Date.parse(text);
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
}

function creditWindows(credits) {
  const windows = [];
  const trial = credits?.trial;
  if (
    trial &&
    Number.isFinite(trial.used) &&
    Number.isFinite(trial.dailyLimit) &&
    trial.dailyLimit > 0
  ) {
    windows.push({
      name: "今日免费额度",
      used: Math.round((trial.used / trial.dailyLimit) * 10000) / 100,
      amount: trial.used,
      limit: trial.dailyLimit,
      unit: "积分",
      ...(isoTime(trial.nextResetAt)
        ? { resetsAt: isoTime(trial.nextResetAt) }
        : {}),
    });
  }
  if (Number.isFinite(credits?.balance)) {
    windows.push({
      name: "积分余额",
      balance: credits.balance,
      unit: "积分",
      display: `${credits.balance} 积分`,
    });
  }
  return windows;
}

function shouldShowModel(id, option) {
  return option("show_unstable_models", false) || id !== "gpt-5.6-luna";
}

function oauthErrorText(error) {
  const message = String(error?.message ?? error ?? "").trim();
  return (message || "Croli 网页授权失败").slice(0, 500);
}

function liveModels(rows, option) {
  const fallback = staticModels();
  const out = {};
  const ranked = rows
    .map((row, index) => ({
      row,
      index,
      id: typeof row === "string" ? row : row?.id,
    }))
    .filter(({ id }) => id && shouldShowModel(id, option))
    .sort((a, b) => {
      const rankA = MODEL_ORDER.get(a.id) ?? (a.id === "gpt-5.6-luna" ? 1000 : 500);
      const rankB = MODEL_ORDER.get(b.id) ?? (b.id === "gpt-5.6-luna" ? 1000 : 500);
      return rankA - rankB || a.index - b.index;
    });

  for (const { row, id } of ranked) {
    const context =
      Number(row?.context_length ?? row?.context_window ?? row?.limit?.context) ||
      fallback[id]?.limit?.context ||
      200000;
    out[id] = {
      ...(fallback[id] ?? modelInfo(id, modelName(id), context)),
      id,
      name: fallback[id]?.name ?? modelName(id),
      api: { id, url: DEFAULT_BASE, npm: SDK },
      status: "active",
    };
  }
  return Object.keys(out).length > 0 ? out : fallback;
}

export const CroliLocalPlugin = async (ctx = {}, options = {}) => {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const option = (key, fallback) => {
    try {
      const value = ctx?.magpie?.option?.(PROVIDER, key);
      return typeof value === "boolean" ? value : fallback;
    } catch {
      return fallback;
    }
  };

  let cachedConnection = null;
  let cachedConnectionUid = "";
  let cacheUntil = 0;
  let pendingManualConnection = null;
  const creditCache = new Map();

  const discoveryOptions = (auth, extraConnections = []) => ({
    auth,
    extraConnections,
    fetchImpl,
    env: options.env,
    magpieConfigDir: options.magpieConfigDir,
    croliDataDir: options.croliDataDir,
    defaultBaseURL: DEFAULT_BASE,
  });

  const accountOptions = () => ({
    fetchImpl,
    env: options.env,
    croliDataDir: options.croliDataDir,
    magpieConfigDir: options.magpieConfigDir,
  });

  const currentProcessCandidates = () =>
    Array.isArray(options.processCandidates)
      ? options.processCandidates
      : readProcessCandidates({
          platform: options.platform,
          exec: options.exec,
        });

  const authUid = (auth) =>
    String(auth?.uid ?? auth?.metadata?.croliUserId ?? "").trim();

  const rememberConnection = (connection, uid = "") => {
    cachedConnection = connection;
    cachedConnectionUid = uid;
    cacheUntil = Date.now() + 15000;
  };

  const connectionForAuth = async (auth) => {
    const fromAuth = connectionFromAuth(auth, DEFAULT_BASE);
    const uid = authUid(auth);
    // 一旦账户里保存了 Croli userId，就只允许使用这个账户自己的本地路由。
    // 不能在该路由失效时回退到全局发现：全局发现拿到的是当前登录账号的路由，
    // 会把旧账号的请求发到新账号上。
    const accountBound = Boolean(auth?.metadata?.croliUserId);
    if (
      cachedConnection &&
      Date.now() < cacheUntil &&
      uid &&
      uid === cachedConnectionUid
    ) {
      return cachedConnection;
    }

    if (accountBound) {
      if (!fromAuth) return null;
      rememberConnection(fromAuth, uid);
      return fromAuth;
    }

    const resolved = await resolveConnection(
      discoveryOptions(auth, fromAuth ? [fromAuth] : []),
    );
    if (resolved) {
      rememberConnection(resolved, uid);
      return resolved;
    }

    if (fromAuth) {
      rememberConnection(fromAuth, uid);
      cacheUntil = Date.now() + 5000;
      return fromAuth;
    }
    return null;
  };

  const accountForConnection = async (connection, manual = false) => {
    if (!connection) return null;
    if (manual) {
      const current = currentProcessCandidates();
      const matches = current.some(
        (candidate) =>
          candidate.baseURL === connection.baseURL &&
          candidate.apiKey === connection.apiKey,
      );
      return matches ? resolveCroliAccount(accountOptions()) : null;
    }
    if (!/^(?:process:|env:|croli-log:|croli-db:)/.test(connection.source ?? "")) {
      return null;
    }
    return resolveCroliAccount(accountOptions());
  };

  const currentLiveConnection = async (extraConnections = []) => {
    for (const candidate of currentProcessCandidates()) {
      const live = await probeConnection(candidate, {
        fetchImpl,
        timeoutMs: 6000,
      });
      if (live) return live;
    }
    return resolveConnection(discoveryOptions(null, extraConnections));
  };

  const autoImport = async () => {
    const connection = await currentLiveConnection(
      pendingManualConnection ? [pendingManualConnection] : [],
    );
    if (!connection) {
      return {
        type: "failed",
        error:
          "没有找到可用的 Croli 本地路由。请保持 Croli 运行，或使用“手动导入本地地址和 Key”。",
      };
    }
    const account = await accountForConnection(connection);
    rememberConnection(connection, account?.uid ?? "");
    return authSuccess(connection, {}, account ?? {});
  };

  /**
   * 网页授权拿到的账号 JWT 与“本机路由 Key”是两套凭据。只有当 Croli
   * 桌面端当前登录的 uid 与刚授权的账号一致时，才把这个本机路由绑给
   * 该账号；否则宁可不给路由，也不能把旧账号的聊天发到新账号上。
   */
  const connectionForOAuthAccount = async (account) => {
    let desktop = null;
    try {
      desktop = await resolveCroliAccount(accountOptions());
    } catch {
      desktop = null;
    }
    if (!desktop || desktop.uid !== account.uid) return null;
    return currentLiveConnection();
  };

  return {
    config(cfg) {
      cfg.provider ??= {};
      cfg.provider[PROVIDER] ??= {
        name: PROVIDER_NAME,
        npm: SDK,
        api: DEFAULT_BASE,
        models: staticModels(),
      };
    },

    auth: {
      provider: PROVIDER,
      maxConcurrency: 4,
      options: [
        {
          key: "show_unstable_models",
          label: "显示不稳定模型",
          description: "显示 gpt-5.6-luna 等在 Croli 上游可能返回 500 的模型。",
          default: false,
          placement: "top",
        },
      ],
      methods: [
        {
          type: "oauth",
          label: "自动发现本机 Croli",
          async authorize() {
            return {
              url: "https://www.croli.net/",
              instructions:
                "请先启动并登录 Croli。Magpie 会读取本机登录态来区分账号并查询积分；令牌只发往 Croli 官方账户接口。",
              method: "auto",
              opened: true,
              callback: autoImport,
            };
          },
        },
        {
          type: "oauth",
          label: "登录 Croli 账号（网页授权）",
          async authorize() {
            const flow = await startCroliOAuth({ fetchImpl });
            return {
              url: flow.url,
              instructions:
                "浏览器会打开 Croli 登录页。登录要添加的账号并点 Allow，完成后会自动回到 Magpie。网页授权用于查这个账号的积分；聊天仍使用 Croli 桌面端当前登录账号的本机路由。",
              method: "auto",
              opened: true,
              async callback(_code, context = {}) {
                try {
                  const result = await flow.complete({
                    signal: context?.signal,
                  });
                  const label =
                    result.email ||
                    result.name ||
                    croliAccountLabel(result.uid);
                  const account = {
                    uid: result.uid,
                    accountId: label,
                    accessToken: result.accessToken,
                    refreshToken: result.refreshToken,
                    expiresAt: result.expiresAt,
                    metadata: {
                      croliUserId: result.uid,
                      croliAccessToken: result.accessToken,
                      ...(result.expiresAt
                        ? {
                            croliExpiresAt: new Date(
                              result.expiresAt,
                            ).toISOString(),
                          }
                        : {}),
                      ...(result.email ? { email: result.email } : {}),
                      ...(result.name ? { accountName: result.name } : {}),
                      accountLabel: label,
                      authSource: "oauth",
                    },
                  };
                  const connection = await connectionForOAuthAccount(account);
                  if (connection) rememberConnection(connection, account.uid);
                  return accountAuthSuccess(account, { connection });
                } catch (error) {
                  return { type: "failed", error: oauthErrorText(error) };
                }
              },
            };
          },
        },
        {
          type: "oauth",
          label: "手动导入本地地址和 Key",
          get prompts() {
            if (pendingManualConnection) return [];
            return [
              {
                type: "text",
                key: "connection",
                message: "粘贴本地接口地址和 API Key",
                placeholder: "http://127.0.0.1:18616/r/.../v1 | <API Key>",
                description: "支持“地址 | Key”、两行文本，或 JSON。只允许本机回环地址。",
              },
            ];
          },
          async ask(inputs = {}) {
            if (!inputs.connection) {
              return {
                type: "text",
                key: "connection",
                message: "粘贴本地接口地址和 API Key",
                placeholder: "http://127.0.0.1:18616/r/.../v1 | <API Key>",
                description: "支持“地址 | Key”、两行文本，或 JSON。只允许本机回环地址。",
              };
            }
            try {
              pendingManualConnection = parseConnection(inputs.connection);
              return null;
            } catch (error) {
              return {
                type: "text",
                key: "connection",
                message: String(error?.message ?? error),
                placeholder: "http://127.0.0.1:18616/r/.../v1 | <API Key>",
              };
            }
          },
          async authorize() {
            if (!pendingManualConnection) {
              throw new Error("没有收到本地连接信息");
            }
            const connection = pendingManualConnection;
            return {
              url: connection.baseURL,
              instructions: "正在验证 Croli 本地接口。",
              method: "auto",
              opened: true,
              async callback() {
                const live = await probeConnection(connection, {
                  fetchImpl,
                  timeoutMs: 6000,
                });
                if (!live) {
                  return {
                    type: "failed",
                    error: "本地接口验证失败，请检查 Croli、地址和 Key 是否仍然有效。",
                  };
                }
                const account = await accountForConnection(live, true);
                rememberConnection(live, account?.uid ?? "");
                return authSuccess(live, {}, account ?? {});
              },
            };
          },
        },
      ],
      refreshLead: 6 * 60 * 60 * 1000,
      async refresh(auth) {
        const connection = await connectionForAuth(auth);
        let account = accountFromAuth(auth);
        if (account?.accessToken) {
          try {
            const refreshed = await refreshCroliAccount(auth, accountOptions());
            if (refreshed) account = refreshed;
          } catch (error) {
            const stillValid =
              account.expiresAt > 0 &&
              account.expiresAt > Date.now() + 60_000;
            if (!stillValid) throw error;
          }
        }
        if (!connection && !account) return undefined;
        const expiresAt =
          account?.expiresAt > 0
            ? account.expiresAt
            : Date.now() + 365 * 24 * 60 * 60 * 1000;
        return {
          ...(connection ? { access: connection.apiKey } : {}),
          refresh: account?.refreshToken || auth?.refresh || "",
          expires: expiresAt,
          ...(account?.accountId ? { accountId: account.accountId } : {}),
          ...(account?.uid ? { uid: account.uid } : {}),
          metadata: {
            ...(auth?.metadata ?? {}),
            ...(connection
              ? { baseURL: connection.baseURL, source: connection.source }
              : {}),
            ...(account?.metadata ?? {}),
          },
        };
      },
      async loader(getAuth) {
        const auth = await getAuth();
        const connection = await connectionForAuth(auth);
        if (!connection) return {};
        return {
          baseURL: connection.baseURL,
          apiKey: connection.apiKey,
          async fetch(input, init) {
            const response = await fetchImpl(input, init);
            if (response.status === 401 || response.status === 403) {
              cachedConnection = null;
              cacheUntil = 0;
            }
            return response;
          },
        };
      },
      async usage(getAuth) {
        const auth = await getAuth();
        let account = accountFromAuth(auth);
        if (!account?.accessToken) {
          return {
            plan: "Croli",
            windows: [],
            error:
              "没有保存 Croli 账户登录态，无法查询积分；聊天仍可使用。请用“自动发现本机 Croli”重新导入。",
          };
        }

        const key = account.uid;
        const cached = creditCache.get(key);
        if (cached && cached.until > Date.now()) {
          return cached.value;
        }

        const signedOut = (cause) => {
          const webSignIn = account.metadata?.authSource === "oauth";
          const error = new Error(
            webSignIn
              ? "该账号的网页授权已失效，积分暂时查不到；聊天仍可使用。请重新用“登录 Croli 账号（网页授权）”授权。"
              : "该账号已退出 Croli 登录，积分暂时查不到；聊天仍可使用。在 Croli 切回该账号后会自动恢复。",
          );
          error.signedOut = true;
          error.cause = cause;
          return error;
        };

        const readCredits = async () => {
          let error;
          try {
            return await fetchCredits(account.accessToken, { fetchImpl });
          } catch (caught) {
            error = caught;
          }
          const status = Number(error?.status);
          if (status !== 401 && status !== 403) throw error;
          // 账号退出登录后 Croli 会吊销 refresh token，续期只会再拿到一次 401。
          if (!account.refreshToken) throw signedOut(error);
          let refreshed;
          try {
            refreshed = await refreshCroliAccount(auth, accountOptions());
          } catch (refreshError) {
            const refreshStatus = Number(refreshError?.status);
            if (
              refreshStatus === 400 ||
              refreshStatus === 401 ||
              refreshStatus === 403
            ) {
              throw signedOut(refreshError);
            }
            throw error;
          }
          if (!refreshed?.accessToken) throw signedOut(error);
          account = refreshed;
          if (auth && typeof auth === "object") {
            auth.metadata = {
              ...(auth.metadata ?? {}),
              ...(refreshed.metadata ?? {}),
            };
          }
          try {
            return await fetchCredits(account.accessToken, { fetchImpl });
          } catch (again) {
            if (again?.status === 401 || again?.status === 403) {
              throw signedOut(again);
            }
            throw again;
          }
        };

        try {
          const credits = await readCredits();
          const value = {
            plan: "Croli",
            balance: `${credits.balance} 积分`,
            windows: creditWindows(credits),
          };
          creditCache.set(key, { until: Date.now() + 30000, value });
          return value;
        } catch (error) {
          if (error?.signedOut) {
            // 已退出的账号每分钟最多问一次，切回该账号后一分钟内自动恢复。
            const value = {
              plan: "Croli",
              windows: [],
              error: String(error.message),
            };
            creditCache.set(key, { until: Date.now() + 60_000, value });
            return value;
          }
          return {
            plan: "Croli",
            windows: [],
            error: `积分查询失败：${String(error?.message ?? error)}；聊天仍可使用。`,
          };
        }
      },
    },

    provider: {
      id: PROVIDER,
      async models(_provider, { auth } = {}) {
        const fallback = staticModels();
        if (!auth) return fallback;
        const connection = await connectionForAuth(auth);
        if (!connection) return fallback;

        try {
          const live = await probeConnection(connection, {
            fetchImpl,
            timeoutMs: 6000,
          });
          return live ? liveModels(live.models, option) : fallback;
        } catch {
          return fallback;
        }
      },
    },

    "chat.headers": async () => {},
  };
};

export const _internal = {
  DEFAULT_BASE,
  PROVIDER,
  STABLE_MODELS,
  creditWindows,
  liveModels,
  staticModels,
};
