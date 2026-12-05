import crypto from 'crypto'

export async function hashSha256(val: string): Promise<string> {
    const cleaned = val.trim().toLowerCase()
    return crypto.createHash('sha256').update(cleaned).digest('hex')
}

export function normalizeDigitsPhone(phone: string): string {
    let digits = phone.replace(/\D/g, '')
    if (digits.startsWith('8') && digits.length === 10) {
        digits = '998' + digits.slice(1)
    } else if (digits.length === 9) {
        digits = '998' + digits
    }
    return digits
}

export function formatFbc(rawFbclid?: string | null): string | undefined {
    if (!rawFbclid) return undefined
    const cleaned = rawFbclid.trim()
    if (cleaned.startsWith('fb.1.')) return cleaned
    return `fb.1.${Date.now()}.${cleaned}`
}

export interface MetaCapiParams {
    pixelId: string
    accessToken: string
    eventName: 'Lead' | 'InitiateCheckout' | 'Purchase' | 'ViewContent'
    eventId?: string
    sourceUrl?: string
    clientIp?: string
    userAgent?: string
    customerPhone: string
    customerName?: string
    fbclid?: string | null
    fbp?: string | null
    value?: number
    currency?: string
    contentName?: string
    contentId?: string
}

export async function sendFbCapiEvent(params: MetaCapiParams): Promise<boolean> {
    const { pixelId, accessToken, eventName, eventId, sourceUrl, clientIp, userAgent, customerPhone, customerName, fbclid, fbp, value, currency, contentName, contentId } = params

    if (!pixelId || !accessToken) {
        console.warn(`[Meta CAPI] Pixel ID or Access Token is missing. Event '${eventName}' skipped.`)
        return false
    }

    try {
        const normPhone = normalizeDigitsPhone(customerPhone)
        const phoneHash = await hashSha256(normPhone)

        const userData: Record<string, any> = {
            ph: [phoneHash]
        }

        if (customerName) {
            const parts = customerName.trim().split(/\s+/)
            if (parts[0]) userData.fn = [await hashSha256(parts[0])]
            if (parts.length > 1) userData.ln = [await hashSha256(parts[parts.length - 1])]
        }

        if (clientIp) userData.client_ip_address = clientIp
        if (userAgent) userData.client_user_agent = userAgent

        const formattedFbc = formatFbc(fbclid)
        if (formattedFbc) userData.fbc = formattedFbc
        if (fbp) userData.fbp = fbp.trim()

        const customData: Record<string, any> = {
            currency: currency || 'UZS',
            value: Number(value || 0),
            content_type: 'product'
        }
        if (contentName) customData.content_name = contentName
        if (contentId) customData.content_ids = [contentId]

        const payload = {
            data: [
                {
                    event_name: eventName,
                    event_time: Math.floor(Date.now() / 1000),
                    event_id: eventId || `${eventName.toLowerCase()}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                    action_source: "website",
                    event_source_url: sourceUrl || "https://sellera.uz",
                    user_data: userData,
                    custom_data: customData
                }
            ],
            access_token: accessToken
        }

        const res = await fetch(`https://graph.facebook.com/v20.0/${pixelId}/events`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        })

        if (!res.ok) {
            const errText = await res.text()
            console.error(`[Meta CAPI Error ${res.status}]:`, errText)
            return false
        }

        console.log(`[Meta CAPI] Event '${eventName}' sent successfully (EMQ optimized)`)
        return true
    } catch (err) {
        console.error("[Meta CAPI Request failed]:", err)
        return false
    }
}
