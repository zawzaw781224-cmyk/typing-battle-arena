"""HTTP polling replacement for the old WebSocket gameplay flow.

Vercel serverless functions cannot hold persistent WebSocket connections,
so the frontend polls GET /rooms/{room_code}/state (~500ms) and sends each
keystroke with POST /rooms/{room_code}/typing. Game state lives in the
database (GameSession progress/HP), exactly as it did under WebSockets.
"""

import os
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app import models, schemas
from app.database import get_db
from app.dependencies import get_current_user

router = APIRouter(prefix="/rooms", tags=["Gameplay"])

# A player counts as "connected" if they polled/typed within this window.
PRESENCE_WINDOW_SECONDS = 10
# Matches the frontend 3-2-1-GO countdown (3s + 0.7s "GO!").
COUNTDOWN_SECONDS = float(os.getenv("GAME_COUNTDOWN_SECONDS", "3.7"))


def _load_room_session(db: Session, room_code: str, user):
    room = (
        db.query(models.GameRoom)
        .filter(models.GameRoom.room_code == room_code)
        .first()
    )
    if room is None:
        raise HTTPException(status_code=404, detail="Room not found")
    if user.id not in [room.host_id, room.guest_id]:
        raise HTTPException(status_code=403, detail="You are not in this room")
    session = (
        db.query(models.GameSession)
        .filter(models.GameSession.room_id == room.id)
        .first()
    )
    if session is None:
        raise HTTPException(status_code=404, detail="Game session not found")
    return room, session


def _touch_presence(room, session, user, now):
    if user.id == room.host_id:
        session.player1_last_seen = now
    else:
        session.player2_last_seen = now


def _is_connected(last_seen, now) -> bool:
    return (
        last_seen is not None
        and (now - last_seen).total_seconds() <= PRESENCE_WINDOW_SECONDS
    )


def _state_payload(db, room, session, user, now, correct=None):
    host = db.query(models.User).filter(models.User.id == room.host_id).first()
    guest = (
        db.query(models.User).filter(models.User.id == room.guest_id).first()
        if room.guest_id is not None
        else None
    )
    host_connected = _is_connected(session.player1_last_seen, now)
    guest_connected = _is_connected(session.player2_last_seen, now)
    winner_id = room.winner_id
    payload = {
        "type": "state",
        "room_code": room.room_code,
        "game_type": room.game_type,
        "status": room.status,
        "user_id": user.id,
        "host_id": room.host_id,
        "guest_id": room.guest_id,
        "host_username": host.username if host else None,
        "guest_username": guest.username if guest else None,
        "target_text": session.target_text,
        "player1_progress": session.player1_progress,
        "player2_progress": session.player2_progress,
        "player1_hp": session.player1_hp,
        "player2_hp": session.player2_hp,
        "host_connected": host_connected,
        "guest_connected": guest_connected,
        "both_connected": host_connected and guest_connected,
        "countdown_ends_at": (
            int(session.countdown_ends_at.timestamp() * 1000)
            if session.countdown_ends_at
            else None
        ),
        "server_now": int(now.timestamp() * 1000),
        "winner_id": winner_id,
        "loser_id": (
            (room.guest_id if winner_id == room.host_id else room.host_id)
            if winner_id is not None
            else None
        ),
        "game_over": room.status == "finished" and winner_id is not None,
    }
    if correct is not None:
        payload["correct"] = correct
        payload["progress"] = (
            session.player1_progress
            if user.id == room.host_id
            else session.player2_progress
        )
    return payload


def _maybe_start_countdown(session, now):
    """Start the shared countdown the first time both players are present."""
    if session.countdown_ends_at is not None:
        return
    if _is_connected(session.player1_last_seen, now) and _is_connected(
        session.player2_last_seen, now
    ):
        session.countdown_ends_at = now + timedelta(seconds=COUNTDOWN_SECONDS)


@router.get("/{room_code}/state")
def get_game_state(
    room_code: str,
    current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    room, session = _load_room_session(db, room_code, current_user)
    now = datetime.utcnow()
    last_seen = (
        session.player1_last_seen
        if current_user.id == room.host_id
        else session.player2_last_seen
    )
    # Polls arrive every 300ms; only write presence every few seconds
    # so the database is not hammered with commits.
    if last_seen is None or (now - last_seen).total_seconds() > 3:
        _touch_presence(room, session, current_user, now)
    if room.status == "playing":
        _maybe_start_countdown(session, now)
    db.commit()
    return _state_payload(db, room, session, current_user, now)


@router.post("/{room_code}/typing")
def submit_typing(
    room_code: str,
    data: schemas.TypingRequest,
    current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    room, session = _load_room_session(db, room_code, current_user)
    now = datetime.utcnow()
    _touch_presence(room, session, current_user, now)

    if room.status != "playing":
        db.commit()
        return _state_payload(db, room, session, current_user, now, correct=False)

    _maybe_start_countdown(session, now)

    # Typing only counts after the shared countdown has finished.
    if (
        session.countdown_ends_at is None
        or now < session.countdown_ends_at
    ):
        db.commit()
        db.refresh(session)
        return _state_payload(db, room, session, current_user, now, correct=False)

    is_host = current_user.id == room.host_id
    progress = session.player1_progress if is_host else session.player2_progress

    if progress >= len(session.target_text):
        db.commit()
        return _state_payload(db, room, session, current_user, now, correct=False)

    # Accept a batch of characters (frontend flushes every ~120ms) so a
    # fast typist is not stuck behind one HTTP request per keystroke,
    # which made the win message arrive long after the text ran out.
    chars = data.text if data.text else (data.char or "")
    correct = True
    winner_id = None

    for char in chars:
        if progress >= len(session.target_text):
            break
        if char != session.target_text[progress]:
            correct = False
            continue
        progress += 1
        if is_host:
            session.player1_progress = progress
        else:
            session.player2_progress = progress

        if progress >= len(session.target_text):
            winner_id = current_user.id

        if winner_id is not None:
            room.winner_id = winner_id
            room.status = "finished"
            room.finished_at = now
            break

    db.commit()
    return _state_payload(db, room, session, current_user, now, correct=correct)
