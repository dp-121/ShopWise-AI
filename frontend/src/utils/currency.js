export function formatCurrencyMinorUnits(amountMinorUnits, currency) {
  if (!Number.isSafeInteger(amountMinorUnits) || !/^[A-Z]{3}$/.test(currency || "")) {
    return "Unavailable";
  }

  try {
    const options = { style: "currency", currency };
    const fractionDigits = new Intl.NumberFormat("en", options)
      .resolvedOptions()
      .maximumFractionDigits;
    return new Intl.NumberFormat("en", {
      ...options,
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    }).format(amountMinorUnits / 10 ** fractionDigits);
  } catch {
    return `${amountMinorUnits} ${currency} minor units`;
  }
}
