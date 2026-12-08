import type { QRCodeToDataURLOptions } from "qrcode"

/**
 * Bantay-Agapay QR styling. Maroon modules (#82172a, ~11:1 contrast against white) on a white
 * background with the standard 4-module quiet zone. The gate scanner (jsQR with
 * inversionAttempts "dontInvert") needs dark modules on a light background, so never invert,
 * lighten the dark colour, or shrink the margin.
 */
export const QR_MAROON = "#82172a"
export const QR_OPTIONS: QRCodeToDataURLOptions = {
  errorCorrectionLevel: "Q",
  margin: 4,
  scale: 12,
  color: { dark: QR_MAROON, light: "#ffffff" },
}
