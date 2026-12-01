import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { CroliLocalPlugin, _internal } from "../index.mjs";

const BASE = "http://127.0.0.1:18616/r/abc123/v1";
const KEY = "test-key-123456";

function makeJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString(
    "base64url",
  );
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.synthetic-signature`;
}

function accountToken(sub, exp = Math.floor(Date.now() / 1000) + 3600) {
  return makeJwt({ sub, exp, client_id: "client_synthetic" });
}

function fakeFetch() {
  return async (url, init) => {
    assert.match(String(url), /\/models$/);
    assert.equal(init.headers.authorization, `Bearer ${KEY}`);
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          data: [
            { id: "DeepSeek-V4.1-Flash" },
            { id: "gpt-5.6-luna" },
            { id: "gpt-6.1-sol" },
            { id: "claude-sonnet-5-5" },
            { id: "gpt-5.6-sol" },
            { id: "claude-opus-5.5" },
          ],
        };
      },
    };
  };
}

function tempDirs(providers) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "croli-free-plugin-"));
  const magpie = path.join(root, "magpie");
  const croli = path.join(root, "croli");
  fs.mkdirSync(magpie);
  fs.mkdirSync(croli);
  if (providers) {
    fs.writeFileSync(path.join(magpie, "providers.json"), JSON.stringify({ providers }));
  }
  return { magpie, croli };
}

test("declares the provider and static models", async () => {
  const plugin = await CroliLocalPlugin({}, {
    env: {},
    fetchImpl: fakeFetch(),
  });
  const cfg = {};
  plugin.config(cfg);

  assert.equal(_internal.PROVIDER, "croli-free");
  assert.equal(cfg.provider["croli-free"].api, _internal.DEFAULT_BASE);
  assert.equal(Object.keys(cfg.provider["croli-free"].models)[0], "gpt-6.1-sol");
  assert.ok(Object.keys(cfg.provider["croli-free"].models).length >= 3);
});

test("loader uses a verified local auth connection", async () => {
  const dirs = tempDirs();
  const plugin = await CroliLocalPlugin({}, {
    env: {},
    magpieConfigDir: dirs.magpie,
    croliDataDir: dirs.croli,
    processCandidates: [],
    fetchImpl: fakeFetch(),
  });
  const loader = await plugin.auth.loader(async () => ({
    access: KEY,
    metadata: { baseURL: BASE },
  }));

  assert.equal(loader.baseURL, BASE);
  assert.equal(loader.apiKey, KEY);
});

test("models read the live catalog and hide Luna by default", async () => {
  const dirs = tempDirs();
  const plugin = await CroliLocalPlugin({}, {
    env: {},
    magpieConfigDir: dirs.magpie,
    croliDataDir: dirs.croli,
    processCandidates: [],
    fetchImpl: fakeFetch(),
  });
  const models = await plugin.provider.models(null, {
    auth: { access: KEY, metadata: { baseURL: BASE } },
  });

  assert.ok(models["DeepSeek-V4.1-Flash"]);
  assert.ok(models["gpt-6.1-sol"]);
  assert.equal(models["gpt-5.6-luna"], undefined);
  assert.deepEqual(Object.keys(models).slice(0, 3), [
    "gpt-6.1-sol",
    "claude-opus-5.5",
    "gpt-5.6-sol",
  ]);
});

test("automatic sign-in imports a verified provider from Magpie", async () => {
  const dirs = tempDirs([{ id: "crolilocal", name: "CroliLocal", chat: BASE, key: KEY }]);
  const plugin = await CroliLocalPlugin({}, {
    env: {},
    magpieConfigDir: dirs.magpie,
    croliDataDir: dirs.croli,
    processCandidates: [],
    fetchImpl: fakeFetch(),
  });
  const authorization = await plugin.auth.methods[0].authorize();
  const result = await authorization.callback();

  assert.equal(result.type, "success");
  assert.equal(result.access, KEY);
  assert.equal(result.metadata.baseURL, BASE);
});

test("two Croli desktop logins become two Magpie accounts", async () => {
  const dirs = tempDirs([{ id: "crolilocal", name: "CroliLocal", chat: BASE, key: KEY }]);
  let current = {
    sub: "user_switch_a",
    email: "switch-a@example.test",
  };
  const fetchImpl = async (url) => {
    if (String(url).endsWith("/models")) {
      return {
        ok: true,
        status: 200,
        async json() {
          return { data: [{ id: "gpt-6.1-sol" }] };
        },
      };
    }
    assert.match(String(url), /oauth\/userinfo$/);
    return {
      ok: true,
      status: 200,
      async json() {
        return { sub: current.sub, email: current.email, name: current.sub };
      },
    };
  };
  const plugin = await CroliLocalPlugin({}, {
    env: {},
    magpieConfigDir: dirs.magpie,
    croliDataDir: dirs.croli,
    processCandidates: [{ baseURL: BASE, apiKey: KEY, source: "process:test" }],
    fetchImpl,
  });

  fs.writeFileSync(
    path.join(dirs.croli, "auth.json"),
    JSON.stringify({
      access_token: accountToken(current.sub),
      refresh_token: "refresh-a",
      expires_at: Math.floor(Date.now() / 1000) + 3600,
    }),
  );
  const authorization = await plugin.auth.methods[0].authorize();
  const first = await authorization.callback();

  current = { sub: "user_switch_b", email: "switch-b@example.test" };
  fs.writeFileSync(
    path.join(dirs.croli, "auth.json"),
    JSON.stringify({
      access_token: accountToken(current.sub),
      refresh_token: "refresh-b",
      expires_at: Math.floor(Date.now() / 1000) + 3600,
    }),
  );
  const second = await (
    await plugin.auth.methods[0].authorize()
  ).callback();

  assert.equal(first.type, "success");
  assert.equal(second.type, "success");
  assert.equal(first.uid, "user_switch_a");
  assert.equal(second.uid, "user_switch_b");
  assert.equal(first.accountId, "switch-a@example.test");
  assert.equal(second.accountId, "switch-b@example.test");
  assert.notEqual(first.uid, second.uid);
});

test("usage reports the Croli credit balance from the saved account JWT", async () => {
  const dirs = tempDirs();
  const sub = "user_usage";
  const token = accountToken(sub);
  const fetchImpl = async (url, init) => {
    assert.match(String(url), /\/credits\/v1\/account\/balance$/);
    assert.equal(init.headers.authorization, `Bearer ${token}`);
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          balance: 4900,
          trial: {
            active: true,
            dailyLimitCredits: 2000,
            usedCredits: 250,
            remainingCredits: 1750,
            nextResetAt: "2026-12-02T00:00:00.000Z",
            endsAt: "2026-12-08T00:00:00.000Z",
          },
        };
      },
    };
  };
  const plugin = await CroliLocalPlugin({}, {
    env: {},
    magpieConfigDir: dirs.magpie,
    croliDataDir: dirs.croli,
    fetchImpl,
  });
  const auth = {
    access: KEY,
    refresh: "refresh-usage",
    uid: sub,
    metadata: {
      croliUserId: sub,
      croliAccessToken: token,
      croliExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
    },
  };

  const usage = await plugin.auth.usage(async () => auth);

  assert.equal(usage.plan, "Croli");
  assert.equal(usage.balance, "4900 积分");
  assert.deepEqual(
    usage.windows.map((window) => window.name),
    ["今日免费额度", "积分余额"],
  );
  assert.equal(usage.windows[0].used, 12.5);
  assert.equal(usage.windows[0].amount, 250);
  assert.equal(usage.windows[1].balance, 4900);
  assert.equal(usage.windows[1].display, "4900 积分");
  assert.equal("used" in usage.windows[1], false);
  assert.equal("amount" in usage.windows[1], false);
  assert.equal("limit" in usage.windows[1], false);
});

test("usage reports a signed-out Croli account instead of a raw HTTP 401", async () => {
  const dirs = tempDirs();
  const sub = "user_signed_out";
  const token = accountToken(sub);
  let calls = 0;
  const fetchImpl = async (url) => {
    calls += 1;
    const body = String(url);
    if (body.includes("/oauth/token")) {
      return {
        ok: false,
        status: 401,
        async json() {
          return { error: "invalid_grant" };
        },
      };
    }
    assert.match(body, /\/credits\/v1\/account\/balance$/);
    return {
      ok: false,
      status: 401,
      async json() {
        return {};
      },
    };
  };
  const plugin = await CroliLocalPlugin({}, {
    env: {},
    magpieConfigDir: dirs.magpie,
    croliDataDir: dirs.croli,
    fetchImpl,
  });
  const auth = {
    access: KEY,
    refresh: "refresh-signed-out",
    uid: sub,
    metadata: {
      croliUserId: sub,
      croliAccessToken: token,
      croliExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
    },
  };

  const usage = await plugin.auth.usage(async () => auth);

  assert.equal(usage.plan, "Croli");
  assert.deepEqual(usage.windows, []);
  assert.match(usage.error, /已退出 Croli 登录/);
  assert.doesNotMatch(usage.error, /HTTP 401/);

  const before = calls;
  const again = await plugin.auth.usage(async () => auth);
  assert.equal(again.error, usage.error);
  assert.equal(calls, before, "a signed-out account is not re-queried every time");
});

test("a signed-out web sign-in asks for authorization again", async () => {
  const dirs = tempDirs();
  const sub = "user_oauth_signed_out";
  const token = accountToken(sub);
  const fetchImpl = async (url) => {
    const body = String(url);
    if (body.includes("/oauth/token")) {
      return {
        ok: false,
        status: 401,
        async json() {
          return { error: "invalid_grant" };
        },
      };
    }
    assert.match(body, /\/credits\/v1\/account\/balance$/);
    return {
      ok: false,
      status: 401,
      async json() {
        return {};
      },
    };
  };
  const plugin = await CroliLocalPlugin({}, {
    env: {},
    magpieConfigDir: dirs.magpie,
    croliDataDir: dirs.croli,
    fetchImpl,
  });
  const auth = {
    access: "",
    refresh: "refresh-oauth-signed-out",
    uid: sub,
    metadata: {
      croliUserId: sub,
      croliAccessToken: token,
      croliExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      authSource: "oauth",
    },
  };

  const usage = await plugin.auth.usage(async () => auth);

  assert.equal(usage.plan, "Croli");
  assert.deepEqual(usage.windows, []);
  assert.match(usage.error, /网页授权已失效/);
  assert.match(usage.error, /登录 Croli 账号（网页授权）/);
  assert.doesNotMatch(usage.error, /HTTP 401/);
});

test("an account-bound auth never borrows another account's discovered route", async () => {
  const dirs = tempDirs([
    { id: "current-account", name: "CroliLocal", chat: BASE, key: KEY },
  ]);
  const plugin = await CroliLocalPlugin({}, {
    env: {},
    magpieConfigDir: dirs.magpie,
    croliDataDir: dirs.croli,
    fetchImpl: async () => {
      throw new Error("loader must not probe or discover another route");
    },
  });
  const oldAccount = {
    access: "old-route-key-123456",
    uid: "user_old_account",
    metadata: {
      croliUserId: "user_old_account",
      baseURL: "http://127.0.0.1:19999/r/old-account/v1",
    },
  };

  const loader = await plugin.auth.loader(async () => oldAccount);

  assert.equal(
    loader.baseURL,
    "http://127.0.0.1:19999/r/old-account/v1",
  );
  assert.equal(loader.apiKey, "old-route-key-123456");
});
