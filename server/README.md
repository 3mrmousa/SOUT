# SOUT — Server (`server/`)

> **Express 5 + Socket.IO 4 + Prisma 8 + PostgreSQL + Redis + Cloudflare R2 backend for SOUT.**

---

## Tech Stack

- **Runtime & Framework:** Node.js (ES Modules), Express `5.3`, TypeScript `6` (`tsx`)
- **Database & ORM:** PostgreSQL 15+ with Prisma 8 (`@prisma/orm-postgres` contract runtime) — schema documented in [`erd.puml`](./erd.puml) and [`src/prisma/contract.prisma`](./src/prisma/contract.prisma)
- **Cache & OTP Store:** Redis (`ioredis` v6, `lazyConnect: true`) for timed OTP codes and multi-step verification sessions
- **Real-Time Gateway (`src/sockets/`):** Modular Socket.IO `4.8` gateway with JWT + `tokenVersion` cookie handshake authentication, multi-session user rooms (`user:<userId>`), online presence, catch-up delivery, typing/recording indicators, and `force_logout`
- **Authentication & Security:**
  - `bcryptjs` password hashing
  - Dual `HttpOnly` cookies: short-lived JWT `access_token` (`15m`, includes `tokenVersion`) + single-use SHA-256 hashed `refresh_token` (`7d`)
  - PostgreSQL `FOR NO KEY UPDATE` row-level locks inside `db.transaction` during token rotation, `logoutAll`, `resetPassword`, and `changePassword`
  - Instant cross-device session revocation via `User.tokenVersion` (validated in both `auth.middleware.ts` and `sockets/index.ts`) + Socket.IO `forceLogoutAllSessions`
  - Strict Zod v4 validation (`validate.middleware.ts`) with automatic email normalization (`.trim().toLowerCase()`) and lowercase-only usernames (`/^[a-z0-9_]+$/`)
  - Centralized global error handling (`error.middleware.ts`) for `AppError`, `ZodError`, `MulterError`, and JWT errors
- **Media Storage & Processing:** Multer (`memoryStorage`), `sharp`, and **Cloudflare R2** (`@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`) for profile avatars and chat attachments (`IMAGE`, `VIDEO`, `AUDIO`/voice notes, `DOCUMENT`)
- **Email:** Nodemailer (`auth.mail.ts`) for registration OTP, welcome emails, forgot-password OTP, password-changed alerts, and 2-step email change verification

---

## API Modules (`/api`)

| Prefix | Module | Key Endpoints & Responsibilities |
| :--- | :--- | :--- |
| `/api/health` | `index.ts` | Health check (`GET /api/health`) |
| `/api/auth` | `modules/auth` | `POST /register/request`, `POST /register/verify`, `POST /login`, `POST /refresh`, `POST /logout`, `POST /logout-all`, `POST /password/forgot`, `POST /password/verify-otp`, `POST /password/reset`, `GET /me` |
| `/api/users` | `modules/user` | `GET /check-username`, `GET /search`, `GET /:id`, `PATCH /profile`, `DELETE /profile`, `PATCH /profile/image`, `DELETE /profile/image`, `PATCH /profile/username`, `PATCH /profile/password`, `POST /profile/email/request`, `POST /profile/email/verify-current`, `POST /profile/email/change` |
| `/api/conversations` | `modules/conversation` | `GET /`, `GET /contacts`, `GET /recipient/:recipientUsername`, `POST /`, `GET /:id` |
| `/api/messages` | `modules/message` | `GET /:conversationId`, `POST /:conversationId` (text + multi-file media/voice upload to R2) |

---

## Real-Time Socket.IO Architecture (`src/sockets/`)

The Socket.IO gateway is modularized under `src/sockets/`:
- **`sockets/index.ts`:** Initializes Socket.IO, verifies `access_token` + `tokenVersion` on handshake, tracks multi-session presence (`onlineUsers: Map<userId, Set<socketId>>`), joins every device into room `user:<userId>`, and exports `getIO`, `isUserOnline`, `getOnlineUserIds`, and `forceLogoutAllSessions`.
- **`sockets/message.socket.ts`:** Handles chat-specific real-time events (catch-up delivery on connect, read receipts, typing, and voice-recording indicators).

| Direction | Event | Purpose |
| :--- | :--- | :--- |
| Server → Client | `get_online_users`, `user_online`, `user_offline` | Multi-session aware presence (offline emitted only when last socket closes) |
| Server → Client | `new_conversation` | Real-time notification when another user starts a chat |
| Server → Client | `new_message`, `message_sent`, `message_delivered`, `messages_read` | Live message delivery, catch-up delivery on reconnect, and read receipts |
| Bidirectional | `typing` / `stop_typing` → `user_typing` / `user_stop_typing` | Live typing indicator |
| Bidirectional | `recording` / `stop_recording` → `user_recording` / `user_stop_recording` | Live voice-note recording indicator |
| Client → Server | `mark_as_read`, `ping` | Mark conversation messages as `READ` and latency check |
| Server → Client | `force_logout` | Instant real-time kick across all devices on `logoutAll`, password change, or password reset |

---

## Folder Structure

```text
server/
├── src/
│   ├── config/                  # mail.config.ts, r2.config.ts, redis.config.ts
│   ├── middlewares/             # auth.middleware.ts, multer.middleware.ts, validate.middleware.ts, error.middleware.ts
│   ├── modules/                 # auth, user, conversation, message (controller, routes, schema, service)
│   ├── prisma/                  # contract.prisma, contract.json, contract.d.ts, db.ts
│   ├── sockets/                 # Modular Socket.IO gateway
│   │   ├── index.ts             # Server init, cookie + tokenVersion auth, presence, forceLogoutAllSessions
│   │   └── message.socket.ts    # Catch-up delivery, mark_as_read, typing, recording
│   ├── types/                   # Shared interfaces (SafeUser, ProfileImageJson, ChatMediaItem, JWTPayload, AuthRequest)
│   ├── utils/                   # errors/, mail/, otp/, password/, r2/, redis/, tokens/
│   └── index.ts                 # Express + HTTP + CORS (web & mobile) + Socket.IO entrypoint
├── migrations/                  # PostgreSQL migrations
├── tests/                       # Node/tsx test suite
├── Dockerfile                   # Node 22 Express + tsx container image (:5000)
├── .dockerignore
├── erd.puml                     # PlantUML Entity-Relationship Diagram
├── prisma.config.ts
└── package.json
```

---

## Getting Started

```bash
cd server
npm install
cp .env.example .env
```

Fill in `server/.env`:
- **Server & CORS:** `NODE_ENV`, `PORT` (`5000`), `CLIENT_URL` (`http://localhost:5001`), `MOBILE_URL` (`http://localhost` for local dev / `https://localhost` for production)
- **Database & Cache:** `DATABASE_URL` (PostgreSQL 15+), `REDIS_URL`
- **Auth:** `JWT_SECRET`
- **Email (Nodemailer):** `MAIL_USER`, `MAIL_PASSWORD`
- **Cloudflare R2:** `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_PUBLIC_URL`

Apply the Prisma 8 database migrations and start the dev server on `http://localhost:5000`:

```bash
npx prisma db migrate
# Or sync contract.json directly without migration files:
# npx prisma db update
npm run dev
```

---

## Docker & Nginx

The backend includes a [`Dockerfile`](./Dockerfile) (`node:22-slim`) that installs dependencies with `npm ci`, exposes port `5000`, and starts the server with `npx tsx src/index.ts`.

When run via the root [`docker-compose.yml`](../docker-compose.yml):
- **Dependencies & Healthchecks:** Waits for `postgres:16-alpine` (`pg_isready`) and `redis:7-alpine` (`redis-cli ping`) to become healthy before starting.
- **Environment Overrides:** Loads secrets (`JWT_SECRET`, `MAIL_*`, `R2_*`) from `server/.env` via `env_file` and overrides internal container networking (`NODE_ENV=production`, `PORT=5000`, `CLIENT_URL=http://localhost`, `MOBILE_URL=http://localhost`, `DATABASE_URL=postgresql://postgres:password@postgres:5432/sout`, `REDIS_URL=redis://redis:6379`).
- **Nginx Reverse Proxy ([`../nginx/nginx.conf`](../nginx/nginx.conf)):**
  - Proxies `/api/` → `http://server:5000` with `Host`, `X-Real-IP`, `X-Forwarded-For`, and `X-Forwarded-Proto` headers.
  - Proxies `/socket.io/` → `http://server:5000` with WebSocket `Upgrade` / `Connection "upgrade"` headers and `proxy_read_timeout 86400`.
  - Sets `client_max_body_size 50M` to support chat media and voice note uploads to Cloudflare R2.

From the repository root:

```bash
# Start full stack (Postgres, Redis, Server, Client, Nginx)
docker compose up --build -d

# Apply Prisma 8 migrations inside the running server container
docker compose exec server npx prisma db migrate

# Verify API health through Nginx
curl http://localhost/api/health
```

### Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start dev server with `tsx watch src/index.ts` |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm run start` | Run compiled production build (`node dist/index.js`) |
| `npm test` | Run tests with `tsx --test` |
