#!/usr/bin/env bash
# ==============================================================================
# FactoryGuard Lite — Turnkey Passive OT Sensor Appliance Installer
# Target OS: Ubuntu Server 24.04 LTS (x86_64 Industrial IPC / ARM64 Edge Box)
#
# Enforces Hardware/Kernel-Level 0-Tx Passive SPAN Discipline:
#   - Removes IPv4/IPv6 addresses from SPAN capture NIC
#   - Disables ARP, Multicast, LRO/GRO/TSO offloads, and IPv6 SLAAC
#   - Configures systemd-networkd persistent promiscuous 0-IP capture link
#   - Installs FactoryGuard SensorWatchDaemon systemd unit
# ==============================================================================
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "[ERROR] Run as root: sudo ./install-sensor-appliance.sh <SPAN_NIC> <SENSOR_ID> <API_URL> <SENSOR_TOKEN>" >&2
  exit 1
fi

SPAN_NIC="${1:-}"
SENSOR_ID="${2:-}"
API_URL="${3:-}"
SENSOR_TOKEN="${4:-}"

if [[ -z "${SPAN_NIC}" || -z "${SENSOR_ID}" || -z "${API_URL}" || -z "${SENSOR_TOKEN}" ]]; then
  echo "Usage: sudo $0 <SPAN_NIC> <SENSOR_ID> <API_URL> <SENSOR_TOKEN>" >&2
  echo "Example: sudo $0 eth1 8c9e2b10-0000-4000-8000-000000000001 https://fg-core.fabrika.local fg_snr_xxx" >&2
  exit 1
fi

echo "[1/5] Hardening passive SPAN interface (${SPAN_NIC}) for strict 0-Tx capture..."
ip addr flush dev "${SPAN_NIC}" || true
ip link set dev "${SPAN_NIC}" arp off multicast off promisc on up
sysctl -w "net.ipv6.conf.${SPAN_NIC}.disable_ipv6=1" >/dev/null

if command -v ethtool >/dev/null 2>&1; then
  ethtool -K "${SPAN_NIC}" rx off tx off gso off tso off gro off lro off 2>/dev/null || true
fi

cat >/etc/systemd/network/10-factoryguard-span.network <<EOF
[Match]
Name=${SPAN_NIC}

[Network]
DHCP=no
LinkLocalAddressing=no
IPv6AcceptRA=no
LLMNR=no
MulticastDNS=no

[Link]
ARP=no
Multicast=no
Promiscuous=yes
ActivationPolicy=always-up
EOF

echo "[2/5] Creating unprivileged factoryguard-sensor service account & spool directories..."
id -u factoryguard >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin factoryguard
mkdir -p /opt/factoryguard /etc/factoryguard /var/spool/factoryguard/pcap /var/log/zeek/current
chown -R factoryguard:factoryguard /var/spool/factoryguard

echo "[3/5] Writing protected sensor credential environment (/etc/factoryguard/sensor.env)..."
cat >/etc/factoryguard/sensor.env <<EOF
FG_SENSOR_ID=${SENSOR_ID}
FG_API_URL=${API_URL}
FG_SENSOR_TOKEN=${SENSOR_TOKEN}
FG_ZEEK_LOG_DIR=/var/log/zeek/current
FG_PCAP_SPOOL_DIR=/var/spool/factoryguard/pcap
FG_WATCH_INTERVAL=15
EOF
chmod 0600 /etc/factoryguard/sensor.env
chown root:factoryguard /etc/factoryguard/sensor.env
chmod 0640 /etc/factoryguard/sensor.env

echo "[4/5] Installing systemd unit (/etc/systemd/system/factoryguard-sensor.service)..."
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ -f "${SCRIPT_DIR}/../systemd/factoryguard-sensor.service" ]]; then
  cp "${SCRIPT_DIR}/../systemd/factoryguard-sensor.service" /etc/systemd/system/factoryguard-sensor.service
fi
systemctl daemon-reload
systemctl enable factoryguard-sensor.service

echo "[5/5] Appliance provisioning complete."
echo "      SPAN Interface : ${SPAN_NIC} (PROMISC, NO-ARP, IPv6-OFF, 0-IP)"
echo "      Start service  : sudo systemctl start factoryguard-sensor"
