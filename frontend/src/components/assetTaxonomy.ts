export const DEVICE_GROUPS = {
  control: ["Denetim sistemleri", "Control systems"],
  supervisory: ["Gözetim sistemleri", "Supervisory systems"],
  network: ["Ağ altyapısı", "Network infrastructure"],
  field: ["Saha donanımı", "Field equipment"],
  generic: ["Genel ve bilinmeyen", "Generic and unknown"],
} as const;

export const DEVICE_TYPES = {
  plc: ["control", "PLC", "PLC"],
  rtu: ["control", "Uzak terminal birimi (RTU)", "Remote terminal unit (RTU)"],
  dcs_controller: ["control", "DCS denetleyicisi", "DCS controller"],
  robot_controller: ["control", "Robot kontrolörü", "Robot controller"],
  remote_io: ["control", "Uzak G/Ç", "Remote I/O"],
  hmi: ["supervisory", "Operatör paneli (HMI)", "Operator panel (HMI)"],
  scada_server: ["supervisory", "SCADA sunucusu", "SCADA server"],
  engineering_workstation: ["supervisory", "Mühendislik istasyonu", "Engineering workstation"],
  industrial_pc: ["supervisory", "Endüstriyel PC", "Industrial PC"],
  historian: ["supervisory", "Proses veri arşivleyicisi", "Process historian"],
  industrial_switch: ["network", "Endüstriyel ağ anahtarı", "Industrial switch"],
  router: ["network", "Yönlendirici", "Router"],
  firewall: ["network", "Güvenlik duvarı", "Firewall"],
  industrial_gateway: ["network", "Endüstriyel ağ geçidi", "Industrial gateway"],
  wireless_access_point: ["network", "Kablosuz erişim noktası", "Wireless access point"],
  vfd: ["field", "Değişken frekans sürücüsü", "Variable frequency drive"],
  networked_sensor: ["field", "Ağ bağlantılı sensör", "Networked sensor"],
  industrial_camera: ["field", "Endüstriyel kamera", "Industrial camera"],
  energy_meter: ["field", "Enerji sayacı", "Energy meter"],
  computer: ["generic", "Bilgisayar", "Computer"],
  server: ["generic", "Sunucu", "Server"],
  network_device: ["generic", "Ağ cihazı", "Network device"],
  unknown_device: ["generic", "Bilinmeyen cihaz", "Unknown device"],
} as const satisfies Record<string, readonly [keyof typeof DEVICE_GROUPS, string, string]>;

export const FORM_FACTORS = {
  modular: ["Modüler", "Modular"], compact: ["Kompakt", "Compact"], rack: ["Raf tipi", "Rack"],
  panel: ["Panel tipi", "Panel"], din_rail: ["DIN rayı", "DIN rail"], desktop: ["Masaüstü", "Desktop"],
  embedded: ["Gömülü", "Embedded"], virtual: ["Sanal", "Virtual"],
} as const;

export const INDUSTRIES = {
  textile: ["Tekstil", "Textile"], water_wastewater: ["Su ve atık su", "Water and wastewater"],
  food_beverage: ["Gıda ve içecek", "Food and beverage"], automotive: ["Otomotiv", "Automotive"],
  energy: ["Enerji", "Energy"], manufacturing: ["İmalat", "Manufacturing"], logistics: ["Lojistik", "Logistics"],
  other: ["Diğer", "Other"],
} as const;

export const IDENTITY_FIELDS = {
  device_type: ["Cihaz türü", "Device type"], form_factor: ["Form faktörü", "Form factor"],
  vendor: ["Üretici", "Manufacturer"], model_family: ["Model ailesi", "Model family"],
  model: ["Model", "Model"], firmware_version: ["Firmware", "Firmware"],
} as const;

const SOURCES = {
  manual: ["Elle girildi", "Manually entered"], csv: ["CSV", "CSV"], legacy: ["Eski kayıt", "Legacy record"],
  sensor: ["Sensör gözlemi", "Sensor observation"], historical: ["Geçmiş gözlem", "Historical observation"],
  demo: ["Demo", "Demo"], unknown: ["Kaynak bilinmiyor", "Unknown source"],
} as const;

type Translate = (tr: string, en: string) => string;
export type TaxonomyDeviceType = keyof typeof DEVICE_TYPES;
export type FormFactor = keyof typeof FORM_FACTORS;
export type IdentityField = keyof typeof IDENTITY_FIELDS;
export type EvidenceSource = keyof typeof SOURCES;

export function deviceTypeLabel(type: string, t: Translate) {
  if (!Object.hasOwn(DEVICE_TYPES, type)) return type;
  const [, tr, en] = DEVICE_TYPES[type as TaxonomyDeviceType];
  return t(tr, en);
}

export function intelligenceSourceLabel(source: string, t: Translate) {
  const [tr, en] = Object.hasOwn(SOURCES, source) ? SOURCES[source as EvidenceSource] : SOURCES.unknown;
  return t(tr, en);
}

export function identityStatusLabel(status: string | undefined, t: Translate) {
  if (status === "verified") return t("Alan doğrulandı", "Field verified");
  if (status === "inferred") return t("Tahmin", "Inferred");
  if (status === "unverified") return t("Alan doğrulanmadı", "Field unverified");
  return t("Bilinmiyor", "Unknown");
}
