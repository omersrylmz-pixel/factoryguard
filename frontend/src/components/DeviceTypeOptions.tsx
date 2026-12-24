import { DEVICE_GROUPS, DEVICE_TYPES } from "./assetTaxonomy";
import { useLang } from "../i18n";

export function DeviceTypeOptions() {
  const { t } = useLang();
  return Object.entries(DEVICE_GROUPS).map(([group, [tr, en]]) => (
    <optgroup key={group} label={t(tr, en)}>
      {Object.entries(DEVICE_TYPES).filter(([, [category]]) => category === group).map(([key, [, nameTr, nameEn]]) => (
        <option key={key} value={key}>{t(nameTr, nameEn)}</option>
      ))}
    </optgroup>
  ));
}
