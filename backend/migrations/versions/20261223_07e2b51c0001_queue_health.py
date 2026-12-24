"""Store the last separately timestamped sensor queue report."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "07e2b51c0001"
down_revision = "07e2a51c0001"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("sensors", sa.Column("last_queue_health", postgresql.JSONB()))
    op.add_column("sensors", sa.Column("last_queue_health_at", sa.DateTime(timezone=True)))


def downgrade():
    op.drop_column("sensors", "last_queue_health_at")
    op.drop_column("sensors", "last_queue_health")
