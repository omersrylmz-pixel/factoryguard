"""Add one-use sensor pairing and staged credential rotation."""

from alembic import op
import sqlalchemy as sa

revision = "07e3b51c0001"
down_revision = "07e2b51c0001"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("sensors", sa.Column("created_by", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")))
    op.add_column("sensors", sa.Column("pairing_state", sa.String(24), nullable=False, server_default="legacy"))
    op.add_column("sensors", sa.Column("paired_at", sa.DateTime(timezone=True)))
    op.add_column("sensors", sa.Column("last_authenticated_delivery_at", sa.DateTime(timezone=True)))
    op.create_check_constraint(op.f("ck_sensors_pairing_state_valid"), "sensors",
                               "pairing_state IN ('legacy','registered','awaiting_pairing','paired')")
    op.create_table(
        "sensor_pairings",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("sensor_id", sa.Uuid(), nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("created_by", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("code_hash", sa.String(64), unique=True, nullable=False),
        sa.Column("candidate_hash", sa.String(64), unique=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True)),
        sa.Column("cancelled_at", sa.DateTime(timezone=True)),
        sa.Column("activated_at", sa.DateTime(timezone=True)),
        sa.ForeignKeyConstraint(["sensor_id", "organization_id"], ["sensors.id", "sensors.organization_id"], ondelete="CASCADE"),
    )
    op.create_index("ix_sensor_pairings_sensor_id", "sensor_pairings", ["sensor_id"])
    op.execute("ALTER TABLE sensor_pairings ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE sensor_pairings FORCE ROW LEVEL SECURITY")
    op.execute("CREATE POLICY fg_tenant_isolation ON sensor_pairings USING ("
               "NULLIF(current_setting('app.current_org_id', true), '') IS NULL OR "
               "organization_id::text = current_setting('app.current_org_id', true))")
    op.create_table(
        "sensor_pairing_attempts",
        sa.Column("bucket", sa.Integer(), primary_key=True),
        sa.Column("source_hash", sa.String(64), primary_key=True),
        sa.Column("attempts", sa.Integer(), nullable=False),
    )


def downgrade():
    op.drop_table("sensor_pairing_attempts")
    op.drop_table("sensor_pairings")
    op.drop_constraint(op.f("ck_sensors_pairing_state_valid"), "sensors", type_="check")
    for column in ("last_authenticated_delivery_at", "paired_at", "pairing_state", "created_by"):
        op.drop_column("sensors", column)
