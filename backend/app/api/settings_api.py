from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from pydantic import BaseModel, Field

from app.config import settings
from app.database.db import get_db
from app.models.models import User
from app.services.auth import get_current_user, hash_password, verify_password

router = APIRouter(prefix="/settings", tags=["settings"])


class ThresholdsUpdate(BaseModel):
    low: int = Field(ge=5, le=45)
    moderate: int = Field(ge=25, le=75)
    high: int = Field(ge=50, le=95)


class ProfileUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=100)


class PasswordUpdate(BaseModel):
    current_password: str
    new_password: str = Field(min_length=6, max_length=128)


@router.get("/thresholds")
async def get_thresholds(current_user: User = Depends(get_current_user)):
    return {
        "low": round(settings.RISK_LOW_THRESHOLD * 100),
        "moderate": round(settings.RISK_MODERATE_THRESHOLD * 100),
        "high": round(settings.RISK_HIGH_THRESHOLD * 100),
    }


@router.put("/thresholds")
async def update_thresholds(
    data: ThresholdsUpdate,
    current_user: User = Depends(get_current_user),
):
    if not (data.low < data.moderate < data.high):
        raise HTTPException(400, "Thresholds must satisfy low < moderate < high")
    settings.RISK_LOW_THRESHOLD = data.low / 100.0
    settings.RISK_MODERATE_THRESHOLD = data.moderate / 100.0
    settings.RISK_HIGH_THRESHOLD = data.high / 100.0
    return {"low": data.low, "moderate": data.moderate, "high": data.high}


@router.put("/profile")
async def update_profile(
    data: ProfileUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    current_user.name = data.name.strip()
    await db.commit()
    await db.refresh(current_user)
    return {"id": current_user.id, "name": current_user.name, "email": current_user.email}


@router.put("/password")
async def change_password(
    data: PasswordUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if not verify_password(data.current_password, current_user.hashed_password):
        raise HTTPException(400, "Current password is incorrect")
    current_user.hashed_password = hash_password(data.new_password)
    await db.commit()
    return {"status": "password_updated"}
