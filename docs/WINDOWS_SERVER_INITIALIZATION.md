# Windows server initialization

Run this procedure before attempting to start KlarySmart. It prepares the application runtime; it is not a Windows installer and does not start the web server.

## Prerequisites

- Windows PowerShell 5.1 or later.
- Node.js 22 or later and npm.
- PostgreSQL 16 or later, reachable from this machine.
- A database named `klarysmart` and the dedicated login roles already provisioned by a DBA.
- The DBA must have completed the role and grant steps in [DEPLOYMENT.md](./DEPLOYMENT.md), including:
  - `scripts/postgres/provision-migration-roles.sql` before migrations;
  - `scripts/postgres/grant-runtime-privileges.sql` after migrations;
  - `scripts/postgres/provision-privileged-roles.sql` after migrations.
- A local `.env` file configured from `.env.example`. It must remain ignored by Git.

The initializer intentionally does not create databases, create login roles, set passwords, alter PostgreSQL services, or grant DBA privileges. Those operations require a separately authenticated DBA session and must follow the security procedure in [DEPLOYMENT.md](./DEPLOYMENT.md).

## Run

From the repository root in PowerShell:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\scripts\initialize-server.ps1
```

To skip dependency installation when dependencies and the lockfile are already present:

```powershell
.\scripts\initialize-server.ps1 -SkipDependencyInstall
```

The script checks Node.js, required environment variables, PostgreSQL URL formats, and that `.env` is Git-ignored. It then installs dependencies when needed, validates the Prisma schema, generates Prisma Client, and applies pending migrations with `prisma migrate deploy`.

## Safety and recovery

- The script stops at the first failed command and does not start the web server.
- It never drops, recreates, truncates, or resets a database.
- It never prints environment variable values or asks for passwords.
- Prisma migrations are applied only through the dedicated `DIRECT_URL` migrator connection configured in the Prisma datasource.
- A successful run does not replace the DBA privilege checks, backup/restore testing, TLS, firewall, or production secret-management requirements.
