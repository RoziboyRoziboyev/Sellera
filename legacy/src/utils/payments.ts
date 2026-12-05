export function generateClickPaymentUrl(orderId: string, amount: number, serviceId = "67890", merchantId = "12345", returnUrl?: string): string {
    const params = new URLSearchParams({
        service_id: serviceId,
        merchant_id: merchantId,
        amount: amount.toFixed(2),
        transaction_param: orderId,
        return_url: returnUrl || `https://sellera.uz/shop/success?order_id=${orderId}&provider=click`
    })
    return `https://my.click.uz/services/pay?${params.toString()}`
}

export function generatePaymePaymentUrl(orderId: string, amount: number, merchantId = "payme_demo_id", returnUrl?: string): string {
    const amountTiyin = Math.round(amount * 100)
    const ret = returnUrl || `https://sellera.uz/shop/success?order_id=${orderId}&provider=payme`
    const rawParams = `m=${merchantId};ac.order_id=${orderId};a=${amountTiyin};c=${ret}`
    const base64Params = Buffer.from(rawParams).toString('base64')
    return `https://checkout.paycom.uz/${base64Params}`
}

export function generateUzumNasiyaUrl(orderId: string, amount: number, merchantId = "uzum_demo"): string {
    const params = new URLSearchParams({
        merchant: merchantId,
        order_id: orderId,
        amount: String(Math.round(amount)),
        success_url: `https://sellera.uz/shop/success?order_id=${orderId}&provider=uzum`,
        cancel_url: `https://sellera.uz/shop/checkout?order_id=${orderId}&cancelled=1`
    })
    return `https://uzumnasiya.uz/checkout?${params.toString()}`
}
