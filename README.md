# Shellf — Self-hosted collection & retro game catalog

Self-hosted web application for cataloging physical media and retro video game collections: organized by **kinds**, **groups**, and **items**, with ROM hashing, external non-copy ROM library sync, in-browser EmulatorJS play, on-the-fly IPS/BPS patching, SRAM save management, ScreenScraper metadata, PriceCharting market valuation, and English/Ukrainian (`en`/`uk`) localization.

## Domain Architecture

- **Kinds** (`/api/kinds`): Fixed top-level categories defining item capabilities:
  - `game` — full emulation, ROMs, IPS/BPS patches, SRAM saves, and ScreenScraper lookup
  - `audio`, `video`, `card`, `book` — physical media cataloging (cover art, photos, manuals, condition, tags, valuation)
  - `wishlist` — tracked wanted items with market price sync
- **Groups** (`/api/groups`, legacy alias `/api/platforms`): Consoles, platforms, or sub-collections belonging to a kind (e.g., NES, Famicom, SNES, Game Boy, GBA, Mega Drive, N64, PlayStation).
- **Items** (`/api/items`, legacy alias `/api/games`): Individual catalog entries with region (`NTSC-J`, `NTSC-U`, `PAL`, `OTHER`), condition, purchase vs. market price, catalog/serial ID, custom tags, cover rotation, media gallery (`box`, `manual`, `photo`), ROMs, patches, saves, and single-click `.zip` pack export (`GET /api/items/:id/pack`).

## Key Features

- **External ROM Library (`ROMS_DIR`)**: Point Shellf at an existing ROM folder on disk without copying files into `./data/`. Discovered files are referenced via `library:` paths and watched automatically:
  - `<ROMS_DIR>/<system>/Game (USA).nes` — auto-creates group/item, parses title & region, computes `CRC32`/`MD5`/`SHA1`
  - `<ROMS_DIR>/<system>/saves/Game.srm` (or `saves/Game/*.sav`) — auto-attaches SRAM saves
  - `<ROMS_DIR>/<system>/hacks/Game.ips` (or `hacks/Game/*.bps`) — auto-attaches IPS/BPS patches
- **On-the-fly IPS/BPS Patching**: Upload or auto-discover `.ips` and `.bps` ROM hacks; patched ROMs are generated on demand and cached under `data/cache/patched/` without modifying original dumps.
- **In-Browser Emulation**: Play base or patched ROMs with SRAM save loading directly in the browser via EmulatorJS.
- **Metadata & Valuation**:
  - **ScreenScraper**: Fetch titles, descriptions, genres/tags, and condition-aware cover/cart art by ROM hash (`CRC32`/`MD5`/`SHA1`) or product serial/catalog code (`SLPS-xxxxx`, `DMG-xx`, etc.).
  - **PriceCharting**: Sync loose, CIB, sealed, box-only, and manual-only market prices matched to item condition and region.
- **Localization & Themes**: Built-in `en` (English) and `uk` (Ukrainian) UI locales plus `dark` and `light` themes (configurable in **Settings**).

## Prerequisites

- [Bun](https://bun.sh) v1.1+ (package manager, bundler, test runner, and backend runtime)
- (Optional) Docker + Docker Compose for production deployment
- (Optional) `htpasswd` (`apache2-utils` / `httpd-tools`) or `openssl` for Nginx HTTP Basic Auth

## Development

```bash
# 1. Install workspace dependencies
bun install

# 2. Configure environment
cp .env.example .env

# 3. Run SQLite migrations and seed default kinds/groups
bun run db:migrate
bun run db:seed

# 4. Start frontend (http://localhost:5173) + backend (http://localhost:3100)
#    (automatically runs `setup:emulator` if EmulatorJS assets are missing)
bun run dev
```

### Workspace Scripts

```bash
bun run dev            # Start frontend + backend in watch mode via Turbo
bun run lint           # Typecheck @shellf/shared, @shellf/backend, and @shellf/frontend (tsc --noEmit)
bun run test           # Run unit tests across workspaces (bun test)
bun run build          # Build production bundles for backend (dist/index.js) and frontend (dist/)
bun run db:generate    # Generate Drizzle SQLite migrations
bun run db:migrate     # Apply pending database migrations
bun run db:seed        # Seed system kinds and default console groups
```

Relative paths in `DATA_DIR`, `DATABASE_URL`, and `ROMS_DIR` are resolved deterministically against the monorepo root (located via `turbo.json`), whether commands are invoked from the repository root, `apps/backend`, or `bun run dist/index.js`.

## Docker Deployment

1. **Create Nginx Basic Auth credentials** (`nginx/.htpasswd` is Git-ignored; see `nginx/.htpasswd.example`):
   ```bash
   htpasswd -c nginx/.htpasswd admin
   # Or using openssl:
   # printf "admin:$(openssl passwd -6)\n" > nginx/.htpasswd
   ```
2. **(Optional) Mount an External ROM Library**:
   In `.env`, set `HOST_ROMS_DIR=/path/to/your/roms` and `ROMS_DIR=/roms`, then uncomment `- ${HOST_ROMS_DIR}:/roms` under `backend.volumes` in `docker-compose.yml`.
3. **Build and start**:
   ```bash
   docker compose up --build -d
   ```

Open http://localhost:8180 and sign in with the credentials created in step 1.

> **Note:** EmulatorJS is downloaded into the Nginx image at build time and overlaid with Shellf's player shell (`apps/frontend/emulator-static/`). Do **not** mount an empty directory over `/var/www/frontend/emulator`.

## ScreenScraper Configuration

Register developer/user credentials at https://www.screenscraper.fr and configure them either:

1. **In the UI** — **Settings → Scraper** (persisted in SQLite), or
2. **Via `.env`** (fallback when UI fields are empty):
   ```env
   SCREENSCRAPER_DEV_ID=your_id
   SCREENSCRAPER_DEV_PASSWORD=your_password
   SCREENSCRAPER_SOFTNAME=shellf
   ```

## Data Layout

Managed files live under `./data/` (external library ROMs remain in `ROMS_DIR`):

```text
data/
├── shellf.db          # SQLite database (WAL mode)
├── roms/              # Uploaded ROM files (<groupId>/<itemId>/)
├── media/             # Uploaded box art, photos, and PDF/image manuals
├── patches/           # Uploaded IPS/BPS patches
├── saves/             # Uploaded SRAM saves (.srm, .sav)
└── cache/
    ├── patched/       # Cached on-the-fly patched ROMs
    └── covers/        # Cached cover assets
```

## Tech Stack

- **Monorepo**: Bun Workspaces + Turborepo + TypeScript (`tsc --noEmit`, `bun:test`)
- **Backend**: Bun + Hono + Drizzle ORM + `bun:sqlite` + Zod (`@shellf/shared`)
- **Frontend**: React 19 + Vite + TanStack Query + React Router
- **Emulation & Deploy**: EmulatorJS + Nginx + Docker Compose
