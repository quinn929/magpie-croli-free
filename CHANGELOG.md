# Changelog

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
