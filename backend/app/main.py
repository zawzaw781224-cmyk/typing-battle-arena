from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app import models
from app.database import Base, SessionLocal, engine
from app.routers import auth, friends, gameplay, rooms

# Fight mode deals 1 HP per correct character against 100 HP, and a race
# needs enough text to reach the finish line, so passages are long
# (about 430-490 characters each).
SEED_PASSAGES = [
    "The quick brown fox jumps over the lazy dog while the morning sun rises over the quiet village and birds begin to sing their songs above the green fields and the slow river below the old stone bridge. Children walk to school along the narrow road, carrying their books and laughing together, while farmers open their gates and lead their animals toward the fresh grass. It is the kind of morning that makes everyone feel awake, hopeful, and ready to begin a brand new day with energy.",
    "Practice makes progress, and every small step you take today brings you closer to the goal you set for yourself, so keep your fingers moving, stay focused on the words, and never give up when it gets hard. Every expert was once a beginner who refused to quit, and every fast typist once searched for each key one by one. Train a little every day, correct your mistakes with patience, and soon your hands will move with speed and confidence on their own.",
    "In a small town by the sea, the fishermen set out before dawn, their boats rocking gently on the waves, while the lighthouse blinked in the distance and the smell of salt filled the cool morning air. By the time the sun climbed above the water, the market was already busy with people buying fresh fish, warm bread, and bright fruit. The whole town moved to the rhythm of the tide, and everyone knew that the sea gave them both work and life.",
    "Technology changes the way we learn, work, and play, but the most important skill is still curiosity, because asking good questions and testing your ideas is how every great invention begins its life. A computer can calculate faster than any person, yet it cannot dream, wonder, or decide what truly matters. The future will belong to people who combine powerful tools with clear thinking, kind hearts, and the courage to build something useful for others.",
    "The library was quiet except for the soft turning of pages, and outside the window rain tapped against the glass while students read their books and dreamed about the journeys they would take. One girl imagined sailing across a wide ocean, another pictured climbing a tall mountain, and a boy in the corner drew a map of a city that did not exist yet. Inside those silent walls, a thousand different worlds were alive at the same time.",
    "A journey of a thousand miles begins with a single step, and the road may be long and full of turns, but each step teaches you something new about the world and about your own strength and patience. You will meet strangers who become friends, face storms that test your courage, and find quiet places where your heart can rest. When you finally arrive, you will understand that the journey itself was the greatest reward of all.",
]


def init_db():
    # Fast path: tables and long passages already exist (normal case).
    # create_all() on every cold start made requests take seconds.
    db = SessionLocal()
    try:
        existing = db.query(models.TypingPassage).all()
        if existing and max(len(p.text) for p in existing) >= 400:
            return
    except Exception:
        db.rollback()
        Base.metadata.create_all(bind=engine)
        existing = []
    try:
        for passage in existing:
            db.delete(passage)
        db.add_all(models.TypingPassage(text=text) for text in SEED_PASSAGES)
        db.commit()
    finally:
        db.close()


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    yield


app = FastAPI(lifespan=lifespan)

# Frontend is served from the same Vercel origin, so CORS is only a
# safety net for preview deployments and local development.
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"https://.*\.vercel\.app|http://localhost(:\d+)?|http://127\.0\.0\.1(:\d+)?",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(friends.router)
app.include_router(gameplay.router)
app.include_router(rooms.router)


@app.get("/")
def home():
    return {"message": "Typing Battle Arena API Running"}
