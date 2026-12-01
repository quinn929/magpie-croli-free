import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  CROLI_CREDITS_BALANCE_URL,
  CROLI_TOKEN_URL,
  CROLI_USERINFO_URL,
  decodeJwtPayload,
  fetchCredits,
  readCroliAuthDocument,
  refreshCroliAccount,
  resolveCroliAccount,
} from "../src/account.mjs";

function makeJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString(
    "base64url",
  );
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.synthetic-signature`;
}

function accountToken(sub = "user_synthetic_account_a", exp = Math.floor(Date.now() / 1000) + 3600) {
  return makeJwt({
    sub,
    exp,
    client_id: "client_synthetic",
  });
}

function writeCroliAuth(root, token, refresh = "refresh-synthetic") {
  fs.writeFileSync(
    path.join(root, "auth.json"),
    JSON.stringify({
      access_token: token,
      refresh_token: refresh,
      expires_at: decodeJwtPayload(token).exp,
    }),
  );
}

function tempCroli() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "croli-account-"));
}

test("reads auth.json and derives a stable uid from the JWT subject", async () => {
  const croli = tempCroli();
  const token = accountToken("user_account_one");
  writeCroliAuth(croli, token);

  const account = await resolveCroliAccount({
    croliDataDir: croli,
    env: {},
    fetchImpl: async (url) => {
      assert.equal(String(url), CROLI_USERINFO_URL);
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            sub: "user_account_one",
            email: "one@example.test",
            name: "Account One",
          };
        },
      };
    },
  });

  assert.equal(account.uid, "user_account_one");
  assert.equal(account.accountId, "one@example.test");
  assert.equal(account.metadata.croliAccessToken, token);
  assert.equal(account.metadata.email, "one@example.test");
});

test("two Croli logins produce two distinct account identities", async () => {
  const croli = tempCroli();
  const fetchImpl = async (_url, init) => {
    const token = String(init.headers.authorization).replace(/^Bearer\s+/i, "");
    const sub = decodeJwtPayload(token).sub;
    return {
      ok: true,
      status: 200,
      async json() {
        return { sub, email: `${sub}@example.test` };
      },
    };
  };

  writeCroliAuth(croli, accountToken("user_account_a"));
  const first = await resolveCroliAccount({ croliDataDir: croli, env: {}, fetchImpl });

  writeCroliAuth(croli, accountToken("user_account_b"));
  const second = await resolveCroliAccount({ croliDataDir: croli, env: {}, fetchImpl });

  assert.notEqual(first.uid, second.uid);
  assert.notEqual(first.accountId, second.accountId);
});

test("reads the credits balance with the account JWT, not the local route key", async () => {
  const token = accountToken("user_credits");
  const credits = await fetchCredits(token, {
    fetchImpl: async (url, init) => {
      assert.equal(url, CROLI_CREDITS_BALANCE_URL);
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
    },
  });

  assert.equal(credits.balance, 4900);
  assert.equal(credits.trial.used, 250);
  assert.equal(credits.trial.dailyLimit, 2000);
});

test("refreshes an expired account token and keeps the same uid", async () => {
  const croli = tempCroli();
  const uid = "user_refresh";
  const oldToken = accountToken(uid, Math.floor(Date.now() / 1000) - 60);
  const newToken = accountToken(uid, Math.floor(Date.now() / 1000) + 3600);
  writeCroliAuth(croli, oldToken, "refresh-old");

  const refreshed = await refreshCroliAccount(
    {
      uid,
      refresh: "refresh-old",
      metadata: {
        croliUserId: uid,
        croliAccessToken: oldToken,
        croliExpiresAt: new Date((Math.floor(Date.now() / 1000) - 60) * 1000).toISOString(),
      },
    },
    {
      croliDataDir: croli,
      env: {},
      fetchImpl: async (url) => {
        if (String(url) === CROLI_TOKEN_URL) {
          return {
            ok: true,
            status: 200,
            async json() {
              return {
                access_token: newToken,
                refresh_token: "refresh-new",
                expires_in: 3600,
              };
            },
          };
        }
        assert.equal(String(url), CROLI_USERINFO_URL);
        return {
          ok: true,
          status: 200,
          async json() {
            return { sub: uid, email: "refresh@example.test" };
          },
        };
      },
    },
  );

  assert.equal(refreshed.uid, uid);
  assert.equal(refreshed.accessToken, newToken);
  assert.equal(refreshed.refreshToken, "refresh-new");

  const persisted = readCroliAuthDocument({ croliDataDir: croli, env: {} });
  assert.equal(persisted.document.access_token, newToken);
  assert.equal(persisted.document.refresh_token, "refresh-new");
});

