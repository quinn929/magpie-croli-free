# Changelog

## 0.6.3 - 2026-12-09

- Release to validate the npm Trusted Publisher OIDC connection. No functional changes.

## 0.6.2 - 2026-12-07

- Add the `free_trial_only` plugin option, on by default: before each chat request, read the current account's today free allowance and refuse the request locally when it is exhausted, missing, or unreadable. This prevents Croli from falling back to the paid credit balance.
- Use one in-flight allowance read per Croli account so concurrent requests share the check, while sequential chats are checked again.
- Keep the switch opt-out for users who explicitly want to spend their credit balance; expose the reason and the option in the returned error.
- Add tests for exhausted allowance, an account with balance but no free allowance, an available allowance, and turning the guard off.
- Serialize Croli token renewal across Magpie's app host and CLI processes with a per-uid lock file, and re-read the newest rotated session when another process wins the refresh race. This prevents one-time Clerk refresh tokens from producing a false “web authorization expired” state.
- When the Croli desktop app is signed in to the same uid, read credits through its loopback desktop API and keep the account usable even if the separate web OAuth grant was revoked.
- Key the usage cache by token fingerprint so a newly reauthorized account is visible immediately instead of showing the previous signed-out error for a minute.

## 0.6.1 - 2026-12-07

- Persist renewed Croli web tokens through Magpie's `client.auth.set` after a 401 in usage or a reward action. Magpie hands plugins a copy of `plugin-auth.json`; changing `auth.refresh` in memory alone lost Clerk's one-time rotated refresh token and the next read failed with `invalid_grant`.
- Add “登录另一个 Croli 账号（隔离窗口）”: open the Croli consent page in a separate Chrome profile so each account has its own Clerk cookie session. Reusing the normal browser session makes one account replace the other and revokes the previous web authorization.
- Keep the existing web sign-in method for the first account and document the difference.
- Add tests for persisted token renewal and isolated browser profile launching.
- Follow Croli 0.0.21's desktop User-Agent.
- Drop stale local routes after a failed probe and fall back to the same account's cloud route instead of reusing an obsolete key.

## 0.6.0 - 2026-12-03

- Add the per-account `daily-first-chat` reward: read the task center, report Croli's `agent_turn_completed` event with a fresh UUID, and read `autoGrantedCredits` plus the task state back.
- Run the first-chat reward after daily check-in when the new `auto_first_chat` plugin option is enabled; skip accounts whose task is already `claimed`/`completed`.
- Keep accounts isolated: each account uses its own Croli JWT and event id, with the same 401/403 refresh path as check-in.
- Add a manual `领首次对话` card action alongside `立即签到`.
- Document that Croli's task center is event-driven and that a normal chat completion does not advance this task.
- Add unit tests for task discovery, already-claimed short circuit, event reporting, pending verification and no-grant handling.

## 0.5.0 - 2026-12-02

- Add GitHub Actions CI across Ubuntu, macOS and Windows, on Node 22 and 24.
- Add a Trusted Publishing workflow: pushing a `v*` tag publishes with npm provenance and no stored npm token.
- Add README install entry points for npm and `magpie://plugin?name=magpie-croli-free`.
- Add `docs/RELEASING.md` with the one-time Trusted Publisher setup and release checklist.
- Skip POSIX `0600` assertions on Windows, where Node does not expose those file modes.

## 0.4.0 - 2026-12-01

- Add `auth.checkin`: read `GET https://ds.croli.net/credits/v1/ops/home`, locate the `daily-checkin` task, and submit `POST https://ds.croli.net/credits/v1/ops/checkin` with the server-provided `taskId`.
- Read `creditsAwarded`, `alreadyCheckedIn` and `streak` back from the check-in response, then re-read the task tree to confirm the task is actually `claimed`/`completed`.
- Map the provider result to Magpie's outcomes: `claimed`, `done`, `ineligible`, `inactive`, `captcha` and `failed`, with a readable Chinese message and the current streak.
- Keep each account isolated: every check-in uses that account's own Croli web JWT. On HTTP 401/403 the plugin refreshes only that account's token once, then retries; a revoked sign-in returns a normal failure that Magpie can retry later.
- Deduplicate concurrent check-ins per Croli `uid` and clear that account's cached credit usage after the attempt.
- Show a `立即签到` card action when the host supports `magpie.cardActions`; clicking it after today's check-in returns `done` without claiming twice.
- Magpie schedules automatic check-in once per Beijing day per signed-in account when the provider's daily check-in setting is enabled; the plugin does not run its own timer.
- Add check-in unit tests for task discovery, already-done short circuit, claimed flow, `alreadyCheckedIn`, inactive tasks, 401 propagation, and a 2xx without a state change.

## 0.3.0 - 2026-12-01

- Match Croli 0.0.20's actual web sign-in parameters: public client `znV4SkcUsY1AektQ`, scope `profile email offline_access`, PKCE S256 and a loopback `/callback` redirect.
- Use the Croli desktop User-Agent for token exchange, userinfo, credits, relay search and device registration instead of a `magpie-croli-free/<version>` or Node/undici UA; allow `CROLI_USER_AGENT` overrides and choose the correct macOS / Windows / Linux system segment.
- On macOS, reuse the device key that the Croli desktop app already stored in Keychain (`croli` / `secret:free-device-key`) and sign cloud chat requests with the same device id. This is the same physical device Croli registered, not a newly invented device.
- When the desktop key is missing or rejected, register a per-account P-256 plugin device with the real `POST /relay/api/device/challenge` + `POST /relay/api/device/register` flow, then use that account's own `csk`. This makes cloud chat work for accounts that never signed in on this machine and on Windows / Linux.
- Give every Croli account its own cloud chat route: each account's web token is exchanged for that account's own `csk` through the signed relay search endpoint. Multiple accounts can now chat independently without switching the Croli desktop login.
- Fall back from a dead or stale local route to the same account's cloud route, so `ECONNREFUSED` on `127.0.0.1:18616` no longer means the account has no models.
- Match the Croli desktop request shape across login, account, device and chat calls: use the Croli UA, and send only `authorization`, `content-type`, `accept-encoding` plus the four `x-croli-*` signature headers on the chat gateway. Node/undici `Accept`, `Accept-Language`, `sec-fetch-*` and `x-stainless-*` headers are not forwarded.
- Use ECDSA P-256 / SHA-256 / DER over `METHOD\nPATH\nTIMESTAMP\nNONCE\nsha256(body)\nsha256(csk)`, with the device id derived from the P-256 public key.
- Keep web-only accounts visible with their own models after signed relay search and device registration succeed; surface device-limit, token and signature errors with actionable Chinese messages.
- Add cloud unit tests for signing, header whitelisting, loopback-route rewriting, per-account relay keys, plugin-device registration and storage, 401 handling and croli.net host validation.

## 0.2.1 - 2026-12-01

- Stop assigning chat models to a Croli account that has web authorization but no live local route. This prevents requests from falling through to the unused `127.0.0.1:18616` default and returning `ECONNREFUSED`.
- Return an actionable route-unavailable error if such an account is called explicitly, instead of silently sending a request to a dead local port.
- Keep credit balances visible for web-only accounts without letting them take chat traffic from the currently signed-in Croli desktop account.
- Hide Croli catalog entries that do not support the OpenAI-compatible chat endpoint, such as `bytedance-seed/seedream-5-5`, instead of offering them as chat models and receiving HTTP 400.

## 0.2.0 - 2026-12-01

- Add “登录 Croli 账号（网页授权）”: sign in to any Croli account in the browser, then read that account's credits even after it has been signed out of the Croli desktop app.
- Bind the local chat route to a web-signed-in account only when the Croli desktop app is currently on the same account; otherwise keep the credits and leave the route empty instead of borrowing another account's key.
- Verify the new sign-in by reading the credit balance before saving it, and report cancel, state mismatch, timeout and token errors in Chinese.
- Ask for a fresh web authorization when a web sign-in's token is revoked, instead of showing a raw HTTP 401.
- Keep the desktop auto-discovery, manual import and per-account JWT identities unchanged.

## 0.1.1 - 2026-12-01

- Treat a signed-out Croli account as a logged-out state instead of showing `积分查询失败：Croli 积分接口 HTTP 401`. Chat keeps working, and the balance recovers within a minute after switching back to that account in Croli.
- Cache the signed-out state for a minute so usage polling does not keep hitting Clerk with a revoked refresh token.
- Add the account-card screenshot and a FAQ entry about the 401.

## 0.1.0 - 2026-12-01

- Initial independent release of `magpie-croli-free`.
- Discover Croli 0.0.19's free-device proxy from running Croli agent processes on macOS (`ps eww -ax`) and Linux (`/proc/<pid>/environ`).
- Support any loopback port, and normalize Anthropic's `/r/<route>` base URL to the OpenAI-compatible `/r/<route>/v1`.
- Derive each Magpie account from the Croli JWT subject, so switching Croli logins adds a distinct account.
- Read the Croli account profile to show a recognizable account name (email or name).
- Add the Magpie `usage` hook: show the current credit balance and today's free-credit allowance.
- Refresh the Croli account session through Clerk when needed, and keep the local route key separate from the account JWT.
- Based on the MIT-licensed `GYSoaring/magpie-croli-local`; see LICENSE and NOTICE.md.
