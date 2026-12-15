// Global Privacy Control: Cal. Civ. Code §1798.135/.136, 11 CCR §7025
export const gpcEnabled = (): boolean =>
  typeof navigator !== "undefined" &&
  (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true
