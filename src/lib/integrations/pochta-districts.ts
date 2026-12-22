import { UZ_REGIONS, type RegionItem } from "@/config/regions";

export interface PochtaDistrictRow {
  id: number;
  region_id: number | null;
  region_name: string | null;
  name_uz: string | null;
  kind?: string | null;
  soato?: string | null;
  active: boolean | null;
}

const APOSTROPHE_VARIANTS_RE =
  /[\u0027\u0060\u00b4\u02b9\u02bb\u02bc\u02bd\u02be\u02bf\u2018\u2019\u201b\u2032]/g;

/**
 * O'zbekcha hudud nomlarini solishtirish uchun normallashtiradi:
 * - barcha apostrof turlarini bitta ASCII `'` ga aylantiradi
 * - kichik harfga o'tkazadi
 * - ortiqcha bo'shliqlarni bitta bo'shliqqa yig'adi
 * - `shahri` va `tumani` qo'shimchalari saqlanadi (farqlanadi!)
 */
export function normalizeUzGeoName(raw: string): string {
  return raw
    .replace(APOSTROPHE_VARIANTS_RE, "'")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Sellera viloyat+tuman nomini `pochta_districts` dagi faol (`active === true`) qator bilan bog'laydi.
 * `kind` maydonidan "shahri"/"tumani" yasamaydi; aynan bitta qator mos kelmasa `null` qaytaradi.
 */
export function matchPochtaDistrict(
  regionName: string,
  districtName: string,
  rows: readonly PochtaDistrictRow[],
): PochtaDistrictRow | null {
  const normRegion = normalizeUzGeoName(regionName);
  const normDistrict = normalizeUzGeoName(districtName);
  if (!normRegion || !normDistrict) return null;

  let found: PochtaDistrictRow | null = null;
  for (const row of rows) {
    if (row.active !== true) continue;
    if (!row.region_name || !row.name_uz) continue;
    if (
      normalizeUzGeoName(row.region_name) === normRegion &&
      normalizeUzGeoName(row.name_uz) === normDistrict
    ) {
      if (found !== null) {
        return null;
      }
      found = row;
    }
  }
  return found;
}

export function findUnmatchedSelleraDistricts(
  rows: readonly PochtaDistrictRow[],
  regions: readonly RegionItem[] = UZ_REGIONS,
): Array<{ region: string; district: string }> {
  const unmatched: Array<{ region: string; district: string }> = [];
  for (const region of regions) {
    for (const district of region.districts) {
      if (!matchPochtaDistrict(region.name, district, rows)) {
        unmatched.push({ region: region.name, district });
      }
    }
  }
  return unmatched;
}
