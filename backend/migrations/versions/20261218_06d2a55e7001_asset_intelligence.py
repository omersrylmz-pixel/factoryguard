"""Add optional device taxonomy and field evidence. The original taxonomy is retained."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "06d2a55e7001"
down_revision = "b723f480cd19"
branch_labels = None
depends_on = None

# Keep a revision-local snapshot so later catalog edits cannot change this migration.
TYPES = (
    "plc", "rtu", "dcs_controller", "robot_controller", "remote_io", "hmi", "scada_server",
    "engineering_workstation", "industrial_pc", "historian", "industrial_switch", "router", "firewall",
    "industrial_gateway", "wireless_access_point", "vfd", "networked_sensor", "industrial_camera",
    "energy_meter", "computer", "server", "network_device", "unknown_device",
)
FORMS = ("modular", "compact", "rack", "panel", "din_rail", "desktop", "embedded", "virtual")
TEXT_FIELDS = {"device_type": 32, "form_factor": 16, "model_family": 200, "functional_role": 200,
               "production_line": 200, "process_description": 500, "installation_location": 200}


def upgrade():
    for name, length in TEXT_FIELDS.items():
        op.add_column("assets", sa.Column(name, sa.String(length), nullable=True))
    op.add_column("assets", sa.Column("field_evidence", postgresql.JSONB(), nullable=False, server_default="{}"))
    op.add_column("assets", sa.Column("classification_conflicts", postgresql.JSONB(), nullable=False, server_default="[]"))
    op.create_check_constraint(op.f("ck_assets_device_type_valid"), "assets", f"device_type IN {TYPES}")
    op.create_check_constraint(op.f("ck_assets_form_factor_valid"), "assets", f"form_factor IN {FORMS}")
    op.create_index(op.f("ix_assets_device_type"), "assets", ["device_type"])


def downgrade():
    op.drop_index(op.f("ix_assets_device_type"), table_name="assets")
    op.drop_constraint(op.f("ck_assets_form_factor_valid"), "assets", type_="check")
    op.drop_constraint(op.f("ck_assets_device_type_valid"), "assets", type_="check")
    for name in ("classification_conflicts", "field_evidence", *TEXT_FIELDS):
        op.drop_column("assets", name)
