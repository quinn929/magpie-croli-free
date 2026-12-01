# Security

## Credentials

This repository must never contain a Croli local route, API key, access token, or other live credential.

The plugin keeps the local API key in Magpie's account store. To distinguish Croli logins and read the credit balance, it also reads the current Croli account JWT from `auth.json` and stores that JWT in Magpie's account store. The account JWT is sent only to Croli's official account endpoints (`clerk.croli.net` for profile/refresh, `ds.croli.net` for credits); it is never sent to the local model bridge or a third party.

Automatic discovery reads credentials only from:

- environment variables
- the current user's Magpie provider configuration
- Croli logs, `auth.json`, and SQLite data under the current user's data directory

The plugin never writes local route credentials back to those files. When a Croli account session is refreshed, only the rotated Croli `auth.json` tokens are written back atomically, and only if the file still belongs to the same account.

## Network boundary

Discovered and manually entered endpoints must use `localhost`, `127.0.0.1`, or `::1`. This prevents a local credential from being sent to a remote host.

## Reporting

Please report a suspected credential leak privately through GitHub Security Advisories. Rotate or restart the affected Croli local bridge before sharing logs.
