// Global Privacy Control: Cal. Civ. Code §1798.135/.136, 11 CCR §7025
// A GPC signal is treated as a request to opt out of sale/sharing, so third-party
// analytics are not loaded for that browser.
export const gpcEnabled = (): boolean =>
  typeof navigator !== 'undefined' &&
  (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
