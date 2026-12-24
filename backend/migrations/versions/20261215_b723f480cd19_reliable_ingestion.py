"""Add durable receipts and source contributions without backfilling legacy counts."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "b723f480cd19"
down_revision = "a421db2e910f"
branch_labels = None
depends_on = None


def scoped_columns():
    return (
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("sensor_id", sa.Uuid(), nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["sensor_id", "organization_id"], ["sensors.id", "sensors.organization_id"], ondelete="CASCADE"),
    )


def upgrade():
    op.add_column("assets", sa.Column("evidence_origin", sa.String(16), server_default="unknown", nullable=False))
    op.add_column("asset_communications", sa.Column("flow_key", sa.String(64), nullable=True))
    op.create_unique_constraint("uq_asset_comm_managed_flow", "asset_communications", ["site_id", "flow_key"])
    op.drop_constraint("uq_asset_comm_flow", "asset_communications", type_="unique")
    op.create_table(
        "ingest_receipts", *scoped_columns(),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("batch_id", sa.String(128), nullable=False),
        sa.Column("body_hash", sa.String(64), nullable=False),
        sa.Column("result", postgresql.JSONB(), nullable=False),
        sa.UniqueConstraint("sensor_id", "kind", "batch_id", name="uq_ingest_receipt_batch"),
    )
    op.create_table(
        "communication_contributions", *scoped_columns(),
        sa.Column("communication_id", sa.Uuid(), sa.ForeignKey("asset_communications.id", ondelete="CASCADE"), nullable=False),
        sa.Column("provenance", sa.String(16), nullable=False),
        sa.Column("capture_id", sa.String(128), nullable=True),
        sa.Column("event_key", sa.String(64), nullable=False),
        sa.Column("input_format", sa.String(64), nullable=False),
        sa.Column("protocol", sa.String(64), nullable=False),
        sa.Column("protocol_confidence", sa.String(16), nullable=False),
        sa.Column("connection_count", sa.Integer(), nullable=False),
        sa.Column("first_seen_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("sensor_id", "provenance", "event_key", name="uq_communication_contribution_event"),
    )
    for table in ("ingest_receipts", "communication_contributions"):
        op.create_index(f"ix_{table}_organization_id", table, ["organization_id"])
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(f"CREATE POLICY fg_tenant_isolation ON {table} USING ("
                   "NULLIF(current_setting('app.current_org_id', true), '') IS NULL OR "
                   "organization_id::text = current_setting('app.current_org_id', true))")
    op.create_index("ix_communication_contributions_communication_id", "communication_contributions", ["communication_id"])


def downgrade():
    # Restoring the previous constraint must fail rather than merge conflicting flow records.
    op.create_unique_constraint("uq_asset_comm_flow", "asset_communications", [
        "site_id", "source_asset_id", "target_asset_id", "protocol", "target_port",
    ])
    op.drop_table("communication_contributions")
    op.drop_table("ingest_receipts")
    op.drop_constraint("uq_asset_comm_managed_flow", "asset_communications", type_="unique")
    op.drop_column("asset_communications", "flow_key")
    op.drop_column("assets", "evidence_origin")
