"""Separate sensor contact, observation and ingest times and preserve flow provenance."""

import sqlalchemy as sa
from alembic import op

revision = "a421db2e910f"
down_revision = "e58a91c34f02"
branch_labels = None
depends_on = None

SENSOR_TIMESTAMPS = (
    "last_contact_at",
    "last_heartbeat_at",
    "last_ingested_at",
    "last_observation_at",
    "last_sensor_observation_at",
    "last_historical_observation_at",
)


def upgrade() -> None:
    for field in SENSOR_TIMESTAMPS:
        op.add_column("sensors", sa.Column(field, sa.DateTime(timezone=True), nullable=True))
    op.add_column("sensors", sa.Column("last_ingestion_source", sa.String(16), nullable=True))
    for table in ("asset_observations", "asset_communications"):
        op.add_column(table, sa.Column("provenance", sa.String(16), nullable=False, server_default="unknown"))


def downgrade() -> None:
    op.drop_column("asset_communications", "provenance")
    op.drop_column("asset_observations", "provenance")
    op.drop_column("sensors", "last_ingestion_source")
    for field in reversed(SENSOR_TIMESTAMPS):
        op.drop_column("sensors", field)
