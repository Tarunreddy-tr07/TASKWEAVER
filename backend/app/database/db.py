from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession
from sqlalchemy.orm import DeclarativeBase
from sqlalchemy import text
from app.config import settings


engine = create_async_engine(
    settings.DATABASE_URL,
    echo=settings.DEBUG,
    future=True,
)

AsyncSessionLocal = async_sessionmaker(
    engine,
    class_=AsyncSession,
    expire_on_commit=False,
)


class Base(DeclarativeBase):
    pass


async def get_db():
    async with AsyncSessionLocal() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise
        finally:
            await session.close()


async def _ensure_columns(conn):
    """Safely add newly introduced columns on existing SQLite databases."""
    if not settings.DATABASE_URL.startswith("sqlite"):
        return
    migrations = {
        "tasks": [
            ("labels", "JSON DEFAULT '[]'"),
            ("subtasks", "JSON DEFAULT '[]'"),
        ],
        "projects": [
            ("is_archived", "BOOLEAN DEFAULT 0"),
            ("organization_id", "VARCHAR"),
        ],
        "users": [
            ("organization_id", "VARCHAR"),
        ],
    }
    for table, cols in migrations.items():
        res = await conn.execute(text(f"PRAGMA table_info({table})"))
        existing = {row[1] for row in res.fetchall()}
        for col_name, col_def in cols:
            if col_name not in existing:
                await conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {col_name} {col_def}"))


async def init_db():
    """Create all tables and safely apply lightweight additive column migrations."""
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await _ensure_columns(conn)
