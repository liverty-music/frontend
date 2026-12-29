/**
 * A yen amount with thousands separators in the fan's language (e.g. 12000 →
 * "12,000"). The messages that hold it write the yen sign or 円 themselves.
 */
export function formatYenAmount(amount: number, language: string): string {
	return amount.toLocaleString(language)
}
