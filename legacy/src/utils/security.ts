const VALID_UZ_PREFIXES = new Set([
    "90", "91", "93", "94", "95", "97", "98", "99",
    "88", "33", "77", "55", "71", "78", "50", "20"
])

export function validateAndNormalizeUzPhone(phone: string): { valid: boolean; normalized?: string; error?: string } {
    let digits = phone.trim().replace(/\D/g, '')

    if (digits.startsWith('8') && digits.length === 10) {
        digits = '998' + digits.slice(1)
    } else if (digits.startsWith('998')) {
        // ok
    } else if (digits.length === 9) {
        digits = '998' + digits
    } else {
        return { valid: false, error: "Telefon raqami noto'g'ri. Masalan: +998 90 123 45 67" }
    }

    if (digits.length !== 12 || !digits.startsWith('998')) {
        return { valid: false, error: "O'zbekiston raqami 9 ta raqamdan iborat bo'lishi kerak (+998 XX XXX XX XX)" }
    }

    const prefix = digits.slice(3, 5)
    if (!VALID_UZ_PREFIXES.has(prefix)) {
        return { valid: false, error: `Noto'g'ri operator kodi (${prefix}). O'zbekiston raqamini kiriting.` }
    }

    return { valid: true, normalized: `+${digits}` }
}
