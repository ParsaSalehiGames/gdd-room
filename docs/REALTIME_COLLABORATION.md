# Real-Time Collaboration & Board Notes Architecture

GDD Room supports real-time multi-user collaboration across projects using native WebSockets (`ws`) and **Yjs (CRDT)** for conflict-free document editing, while remaining 100% compatible with the file-first project structure, Git Sync, Docker/Caddy VPS deployment, and Windows Desktop builds.

## 1. Architecture Overview

| Layer | Implementation | Location |
|---|---|---|
| **Transport** | Native WebSocket server (`ws`) attached to Express HTTP server at `/ws/projects/:projectId` (SSE `/api/projects/:id/events` kept as fallback) | `server/collab.mjs`, `server/index.mjs` |
| **Authentication & RBAC** | Reuses existing `studiolite_sid` HMAC-signed `HttpOnly` cookie and `canUserAccessProject` / `canUserWriteProject` / `getUserProjectRole` | `server/auth.mjs`, `server/project.mjs` |
| **Board Notes Storage** | Granular atomic patch APIs (`POST/PATCH/DELETE /api/projects/:id/board/items*`, `comments*`, `links*`) serialized per project via `withBoardLock` on `BOARD.json` | `server/project.mjs`, `server/index.mjs` |
| **Collaborative Docs** | Per-document `Y.Doc` (`Y.Text('content')`) synchronized over WebSocket (`doc:join`, `doc:init`, `doc:update`, `doc:saved`, `doc:flush`, `doc:leave`) with debounced atomic disk flush | `server/collab.mjs`, `src/hooks/useCollaborativeDoc.ts` |
| **Presence & Indicators** | Per-project collaboration session tracking online/recently-offline users, current view, `viewing`/`editing` mode, active item, typing state, and cursor line/col | `server/collab.mjs`, `src/components/PresenceBar.tsx` |

## 2. Sync Levels by Module

- **GDD & Markdown Documents (`*.md`)**: Real-time **Yjs CRDT** collaborative editing + Live Cursors (`Ln/Col` & selection) + Typing indicators + Debounced disk persistence.
- **Level Board & Notes (`BOARD.json`)**: Patch-level real-time sync (`item:create`, `item:update`, `item:delete`, `comment:add`, `comment:delete`, `link:create`, `link:delete`) + Ephemeral live drag/resize previews (`board:preview`) + Per-card presence rings.
- **Other Project Modules (Kanban, Balance, Ideas, Dialogue, Playtest, Devlog, Overview, etc.)**: Real-time Presence (current view & editing state) + Live refresh notifications.

## 3. Security & Privacy Guarantees

- WebSocket upgrades require a valid session cookie in `VPS_MODE=true` (`401 Unauthorized` otherwise) and project membership (`403 Forbidden` for non-members).
- `viewer` accounts can join sessions and receive updates, but write actions (Board mutations, `board:preview`, `doc:update`, `doc:flush`) are rejected with `403` / `FORBIDDEN`.
- Presence payloads expose only public display metadata (`clientId`, `userId`, `displayName`, `initials`, `color`, `role`, `status`, `view`, `mode`, `itemId`, `itemTitle`, `field`, `isTyping`, `cursor`, `lastActiveAt`). No password hashes, tokens, or filesystem paths are ever broadcast.
- Heartbeat pings (default `15000ms`, configurable via `COLLAB_HEARTBEAT_MS`) terminate dead sockets and transition departed users to `offline` immediately.

## 4. Multi-Instance / Horizontal Scaling Considerations

Currently, `server/collab.mjs` uses `InMemoryCollabBus` and holds active `ProjectSession` and `Y.Doc` instances in a single Node.js process—ideal for Docker/Caddy single-VPS and Desktop deployments with zero external database dependencies.

To scale horizontally across multiple Node.js instances behind a load balancer:
1. Enable **sticky sessions** keyed by `projectId` so all collaborators on the same project hit the same worker (simplest path for Yjs rooms).
2. Or replace `InMemoryCollabBus` with a **Redis Pub/Sub** adapter to fan out `presence:*`, `sync`, `board:preview`, and `doc:update` messages across instances, paired with shared storage (NFS/S3) or a Redis/Postgres persistence layer for `Y.Doc` state.

## 5. Verification

Run the full verification suite including all 8 collaboration scenarios:

```bash
npm run verify
```

Or run the collaboration test suite standalone:

```bash
node scripts/test-collab.mjs
```
