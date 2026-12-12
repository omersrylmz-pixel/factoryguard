"""phase 11: 9 risk rules, user TOTP MFA & persistent lockout, and PostgreSQL RLS policies

Revision ID: e58a91c34f02
Revises: d92f31a84b01
Create Date: 2026-12-12 02:50:00.000000
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "e58a91c34f02"
down_revision: str | None = "d92f31a84b01"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_RLS_TABLES = (
    "sites",
    "zones",
    "sensors",
    "assets",
    "asset_observations",
    "asset_communications",
    "risk_findings",
    "audit_logs",
)

_NINE_RULES = (
    "'NEW_ASSET', 'UNKNOWN_OT_ASSET', 'UNEXPECTED_COMMUNICATION', "
    "'UNAPPROVED_REMOTE_PATH', 'KNOWN_VULNERABILITY', 'ASSET_NOT_SEEN', "
    "'PURDUE_VIOLATION', 'CLEARTEXT_OT_ADMIN', 'DANGEROUS_OT_COMMAND'"
)

_SIX_RULES = (
    "'NEW_ASSET', 'UNKNOWN_OT_ASSET', 'UNEXPECTED_COMMUNICATION', "
    "'UNAPPROVED_REMOTE_PATH', 'KNOWN_VULNERABILITY', 'ASSET_NOT_SEEN'"
)


def upgrade() -> None:
    # 1. Users: TOTP MFA & persistent multi-worker login lockout
    op.add_column("users", sa.Column("mfa_secret", sa.String(length=64), nullable=True))
    op.add_column(
        "users",
        sa.Column("mfa_enabled", sa.Boolean(), server_default="false", nullable=False),
    )
    op.add_column(
        "users",
        sa.Column("failed_login_attempts", sa.Integer(), server_default="0", nullable=False),
    )
    op.add_column(
        "users",
        sa.Column("locked_until", sa.DateTime(timezone=True), nullable=True),
    )

    # 2. Risk rules constraint: 6 -> 9 deterministic OT rules
    op.drop_constraint(op.f("ck_risk_findings_rule_key_valid"), "risk_findings", type_="check")
    op.create_check_constraint(
        op.f("ck_risk_findings_rule_key_valid"),
        "risk_findings",
        f"rule_key IN ({_NINE_RULES})",
    )

    # 3. PostgreSQL Row-Level Security (RLS) second line of defense for tenant isolation
    for tbl in _RLS_TABLES:
        null_clause = "OR organization_id IS NULL" if tbl == "audit_logs" else ""
        op.execute(sa.text(f"ALTER TABLE {tbl} ENABLE ROW LEVEL SECURITY"))
        op.execute(sa.text(f"ALTER TABLE {tbl} FORCE ROW LEVEL SECURITY"))
        op.execute(
            sa.text(
                f"""
                CREATE POLICY fg_tenant_isolation ON {tbl}
                USING (
                    current_setting('app.current_org_id', true) IS NULL
                    OR current_setting('app.current_org_id', true) = ''
                    OR organization_id::text = current_setting('app.current_org_id', true)
                    {null_clause}
                )
                WITH CHECK (
                    current_setting('app.current_org_id', true) IS NULL
                    OR current_setting('app.current_org_id', true) = ''
                    OR organization_id::text = current_setting('app.current_org_id', true)
                    {null_clause}
                )
                """
            )
        )


def downgrade() -> None:
    for tbl in _RLS_TABLES:
        op.execute(sa.text(f"DROP POLICY IF EXISTS fg_tenant_isolation ON {tbl}"))
        op.execute(sa.text(f"ALTER TABLE {tbl} NO FORCE ROW LEVEL SECURITY"))
        op.execute(sa.text(f"ALTER TABLE {tbl} DISABLE ROW LEVEL SECURITY"))

    op.execute(
        sa.text(
            "DELETE FROM risk_findings WHERE rule_key IN ('PURDUE_VIOLATION', 'CLEARTEXT_OT_ADMIN', 'DANGEROUS_OT_COMMAND')"
        )
    )
    op.drop_constraint(op.f("ck_risk_findings_rule_key_valid"), "risk_findings", type_="check")
    op.create_check_constraint(
        op.f("ck_risk_findings_rule_key_valid"),
        "risk_findings",
        f"rule_key IN ({_SIX_RULES})",
    )

    op.drop_column("users", "locked_until")
    op.drop_column("users", "failed_login_attempts")
    op.drop_column("users", "mfa_enabled")
    op.drop_column("users", "mfa_secret")
