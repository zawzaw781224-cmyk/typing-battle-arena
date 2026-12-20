# Typing Battle Arena

A real-time two-player typing competition web app. Create a room, share the room code, and race a friend — whoever finishes the passage first wins.

**Live demo:** https://typing-battle-arena-gamma.vercel.app

## Features

- Account registration and login (JWT)
- Create / join a room with a short room code
- Ready-up flow with a synchronized countdown
- Type directly in the passage box — correct characters turn green, wrong ones flash red
- Live opponent position marker and progress percentage for both players
- Phone-friendly input handling (mobile keyboard autocorrect does not break typing)
- Match history

## Tech stack

- **Frontend:** HTML, CSS, vanilla JavaScript
- **Backend:** Python, FastAPI, SQLAlchemy
- **Database:** PostgreSQL (Neon)
- **Hosting:** Vercel (static frontend + serverless API)

## How it works

The game originally used WebSockets on Render. It was revived on Vercel serverless, which cannot hold persistent socket connections, so gameplay now runs on short-interval HTTP polling:

- The client polls `GET /api/rooms/{room_code}/state` for the full game state (progress, status, winner, countdown).
- Keystrokes are batched and sent to `POST /api/rooms/{room_code}/typing`, where every character is validated server-side.
- Game state lives in the database, so a mid-game refresh recovers cleanly.

## Project structure

```
frontend/   Static pages (login, dashboard, lobby, game, result, history)
backend/    FastAPI app (auth, rooms, gameplay routers)
api/        Vercel serverless entry point
alembic/    Database migrations
```

## Environment variables

| Name | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string |
| `SECRET_KEY` | JWT signing secret |

## Run locally

```bash
pip install -r requirements.txt
uvicorn backend.app.main:app --reload
```

Then serve the `frontend/` folder with any static file server and point the API base URL at your local backend.
