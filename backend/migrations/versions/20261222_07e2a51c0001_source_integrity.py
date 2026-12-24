"""Record source admission without promoting existing sensor data."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "07e2a51c0001"
down_revision = "06d2a55e7001"
branch_labels = None
depends_on = None

EVIDENCE_TABLES = ("asset_observations", "communication_contributions", "ingest_receipts")


def upgrade():
    op.add_column("sensors", sa.Column("source_profile", sa.String(16), server_default="archive", nullable=False))
    op.create_check_constraint(op.f("ck_sensors_source_profile"), "sensors", "source_profile IN ('archive', 'live_zeek')")
    op.add_column("sensors", sa.Column("last_operational_observation_at", sa.DateTime(timezone=True)))
    op.add_column("sensors", sa.Column("last_ingest_integrity", postgresql.JSONB()))
    for table in EVIDENCE_TABLES:
        op.add_column(table, sa.Column("source_integrity", postgresql.JSONB()))
    op.add_column("asset_communications", sa.Column("operational_baseline_at", sa.DateTime(timezone=True)))


def downgrade():
    op.drop_column("asset_communications", "operational_baseline_at")
    for table in reversed(EVIDENCE_TABLES):
        op.drop_column(table, "source_integrity")
    op.drop_column("sensors", "last_ingest_integrity")
    op.drop_column("sensors", "last_operational_observation_at")
    op.drop_constraint(op.f("ck_sensors_source_profile"), "sensors", type_="check")
    op.drop_column("sensors", "source_profile")
