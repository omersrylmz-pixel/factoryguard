"""SQL inventory counts shared by the filtered list, posture and reports."""

from pydantic import BaseModel
from sqlalchemy import func

from app.asset_taxonomy import DEVICE_TYPES

INDUSTRIAL_ASSET_TYPES = ("plc", "hmi", "scada_server", "industrial_pc", "engineering_workstation")
INDUSTRIAL_DEVICE_TYPES = INDUSTRIAL_ASSET_TYPES + tuple(
    code for code, kind in DEVICE_TYPES.items() if code not in INDUSTRIAL_ASSET_TYPES
    and (kind.category in ("control", "supervisory", "field") or code in ("industrial_switch", "industrial_gateway"))
)


class InventoryCounts(BaseModel):
    total: int
    verified: int
    unverified: int
    industrial: int


def inventory_count_columns(asset):
    return (
        func.count().label("total"),
        func.count().filter(asset.is_verified.is_(True)).label("verified"),
        func.count().filter(func.coalesce(asset.device_type, asset.asset_type).in_(INDUSTRIAL_DEVICE_TYPES)).label("industrial"),
    )


def inventory_counts(total: int, verified: int, industrial: int) -> InventoryCounts:
    return InventoryCounts(total=total, verified=verified, unverified=total - verified, industrial=industrial)
