"""拍摄计划 API。"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException

from backend.core.constants import ACCESSORY_TYPES, CONTAINER_TYPES, RACK_LEVELS
from backend.schemas.shooting_plan import SHOOTING_PLAN_LIMITS, ShootingPlanRequest
from backend.services.shooting_plan import build_shooting_plan

router = APIRouter()

@router.get("/shooting-plan/config")
async def get_shooting_plan_config() -> dict[str, Any]:
    return {
        "containers": list(CONTAINER_TYPES),
        "accessories": list(ACCESSORY_TYPES),
        "rack_levels": [int(level) for level in RACK_LEVELS if level.isdigit()],
        "limits": SHOOTING_PLAN_LIMITS,
    }

@router.post("/shooting-plan")
def generate_shooting_plan(plan: ShootingPlanRequest) -> dict[str, Any]:
    # FastAPI runs this synchronous CPU task outside the event loop, so
    # generating a large plan does not block image browsing or live updates.
    try:
        return build_shooting_plan(plan)
    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail={"code": "invalid_shooting_plan", "message": str(exc)},
        ) from exc
