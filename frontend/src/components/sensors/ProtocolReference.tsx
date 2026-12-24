import { useState } from "react";
import { useLang } from "../../i18n";
import { Card, CopyButton } from "../ui";

const descriptions: Record<string, string[]> = {
  MODBUS: [
    "MBAP Header · Transaction ID: 0x01A4 (420) · Protocol ID: 0x0000 (Modbus TCP)",
    "Length: 6 bytes · Unit Identifier: 0x01 (Slave PLC #1)",
    "Function Code: 0x03 (Read Holding Registers) · Reference: 40001..40010",
  ],
  S7COMM: [
    "TPKT Header · Version: 3 · Length: 31 bytes · ISO 8073 COTP DT Data (0xF0)",
    "S7 Communication · Protocol ID: 0x32 · ROSCTR: Job (0x01) · Read SZL",
  ],
  ENIP: [
    "EtherNet/IP Encapsulation · Command: SendRRData (0x006F)",
    "Common Industrial Protocol (CIP) · Service: 0x4C (Read Tag Service)",
  ],
  IEC104: [
    "IEC 60870-5-104 APCI · Start Byte: 0x68 · Port TCP/2404",
    "Control Field: I/S/U-Format Supervisory & Telecontrol ASDU Telemetry",
  ],
  MMS: [
    "TPKT (0x03 0x00) + COTP (ISO 8073) · ISO-TSAP Port TCP/102",
    "IEC 61850 MMS (ISO 9506) · Substation IED Confirmed-Request / Initiate PDU",
  ],
  MQTT: [
    "MQTT Fixed Header · Port TCP/1883 · IIoT Broker Telemetry Channel",
    "Packet Type: CONNECT / PUBLISH · Topic-Based Edge Sensor Stream",
  ],
  ETHERCAT: [
    "EtherCAT Frame Header · Type: 0x1 (ECAT Datagram) · Port UDP/34980",
    "Real-Time Motion/Drive Cyclic I/O Process Data Image",
  ],
  HARTIP: [
    "HART-IP Header · Version: 1 · Port TCP/UDP 5094",
    "Process Instrumentation Session / Pass-Through Field Transmitter Telemetry",
  ],
  FINS: [
    "Omron FINS Frame · ICF=0x80 RSV=0x00 GCT=0x02 · Port UDP/TCP 9600",
    "Factory Interface Network Service · Memory Area Read / Controller Status",
  ],
  MELSEC: [
    "Mitsubishi MELSEC MC-3E Binary · Subheader: 0x5000 · Port TCP/UDP 5007",
    "PLC Device Memory Batch Read/Write (D/M/X/Y Registers)",
  ],
  SRTP: [
    "GE Fanuc / Emerson SRTP Header · 56-Byte Control Frame · Port TCP/18245",
    "Service Request Protocol · PLC Register & Program Status Telemetry",
  ],
  FOX: [
    "Tridium Niagara Fox ASCII Header · Port TCP/1911 & 4911",
    "Building Management / SCADA Station Metadata & Point Sync",
  ],
  ADS: [
    "Beckhoff TwinCAT AMS/TCP Header · 32-Byte AMS Routing Frame · Port TCP/48898",
    "ADS Command Set · Read/Write/ReadState/DeviceNotification (TwinCAT PLC Runtime)",
  ],
  CODESYS: [
    "CODESYS V3 Block Driver Header · Magic 0x000117E8 · Port TCP/11740",
    "IEC 61131-3 Runtime · Online Login / Download / Variable Access Services",
  ],
  DELTAV: [
    "Emerson DeltaV DCS Control Bus Header · Magic 0xFACE · Port UDP/18507",
    "Controller / ProPlus Engineering Station Module Sync & Control Write",
  ],
  VNETIP: [
    "Yokogawa CENTUM VP Vnet/IP Frame · Header 'VNIP' v1 · Port UDP/34378",
    "Field Control Station (FCS) & Human Interface Station (HIS) Real-Time Control Bus",
  ],
};

const modbusExample = [
  `0000  00 1b 1b c4 09 a2 00 0e  8c 7a 31 10 08 00 45 00   ........ .z1...E.`,
  `0010  00 4c 2b 19 40 00 40 06  7a c1 0a 0a 14 63 0a 00   .L+.@.@. z....c..`,
  `0020  00 14 c4 32 01 f6 1b 82  44 a0 9e 11 04 50 18 01   ...2.... D....P..`,
  `0030  f5 e4 3a 00 01 a4 00 00  00 06 01 03 00 00 00 0a   ..:..... ........`,
].join("\n");

export function ProtocolReference({ protocols }: { protocols: readonly string[] }) {
  const { t } = useLang();
  const [protocol, setProtocol] = useState("MODBUS");
  return (
    <Card
      title={t("Eğitim ve Protokol Referansı", "Educational Protocol Reference")}
      subtitle={t("Aşağıdaki sabit örnekler eğitim amaçlıdır. Yakalanan paketlerin içeriği burada gösterilmez.",
        "These fixed examples are for education. Captured packet contents are unavailable here.")}
    >
      <label className="flex flex-wrap items-center gap-2 text-xs">
        {t("Referans protokolü", "Reference protocol")}
        <select value={protocol} onChange={(event) => setProtocol(event.target.value)}
          className="rounded border border-zinc-300 bg-white px-2 py-1 dark:border-white/10 dark:bg-zinc-900">
          {protocols.map(item => <option key={item}>{item}</option>)}
        </select>
      </label>
      {descriptions[protocol] ? (
        <ul className="mt-2 space-y-1 font-mono text-xs">
          {descriptions[protocol].map(line => <li key={line}>{line}</li>)}
        </ul>
      ) : (
        <p className="mt-2 text-xs text-slate-500">{t("Bu protokol için ayrıntılı şablon yok.", "No detailed template is available for this protocol.")}</p>
      )}
      {protocol === "MODBUS" && (
        <div className="mt-3 rounded-md bg-zinc-950 p-3 text-xs text-zinc-200">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span>{t("Modbus referans hex şablonu", "Modbus reference hex template")}</span>
            <CopyButton value={modbusExample} label={t("Referans hex şablonunu kopyala", "Copy reference hex template")} />
          </div>
          <pre className="overflow-x-auto">{modbusExample}</pre>
        </div>
      )}
    </Card>
  );
}
