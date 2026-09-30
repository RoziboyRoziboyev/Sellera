'use server'

import { createClient } from '@/utils/supabase/server'
import { validateAndNormalizeUzPhone } from '@/utils/security'
import { sendFbCapiEvent } from '@/utils/capi'
import { notifyNewLead, notifyPaidOrder, notifyCodOrder } from '@/utils/telegram'
import { generateClickPaymentUrl, generatePaymePaymentUrl, generateUzumNasiyaUrl } from '@/utils/payments'

export async function captureLead(
    productId: string,
    name: string,
    phone: string,
    fbclid?: string | null,
    fbp?: string | null,
    eventId?: string | null,
    clientIp?: string,
    userAgent?: string,
    sourceUrl?: string
) {
    const supabase = await createClient()

    // 1. Phone validation & normalization
    const phoneCheck = validateAndNormalizeUzPhone(phone)
    if (!phoneCheck.valid || !phoneCheck.normalized) {
        return { error: phoneCheck.error || "Noto'g'ri telefon raqami" }
    }
    const cleanPhone = phoneCheck.normalized

    // 2. 30-minute Deduplication (Anti-Spam / Double Click)
    const thirtyMinAgo = new Date(Date.now() - 30 * 60 * 1000).toISOString()
    const { data: recentOrder } = await supabase
        .from('orders')
        .select('*')
        .eq('product_id', productId)
        .eq('customer_phone', cleanPhone)
        .gte('created_at', thirtyMinAgo)
        .in('status', ['lead', 'lead_captured', 'checkout_opened'])
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()

    if (recentOrder) {
        // Return existing order without creating duplicate or spamming Telegram
        return { data: recentOrder }
    }

    // 3. Fetch product info
    const { data: product } = await supabase
        .from('products')
        .select('*, profiles!inner(telegram_chat_id)')
        .eq('id', productId)
        .single()

    if (!product) {
        return { error: "Mahsulot topilmadi" }
    }

    // 4. Insert new order
    const { data: newOrder, error } = await supabase.from('orders').insert({
        product_id: productId,
        customer_name: name.trim(),
        customer_phone: cleanPhone,
        amount: Number(product.price),
        status: 'lead_captured',
        fb_click_id: fbclid || null,
        fb_event_id: eventId || null
    }).select().single()

    if (error || !newOrder) {
        console.error("Lead insertion error:", error)
        return { error: error?.message || "Lidni saqlashda xatolik" }
    }

    // 5. Telegram Notification
    const chatId = (product.profiles as any)?.telegram_chat_id || (product.profiles as any)?.[0]?.telegram_chat_id
    if (chatId) {
        notifyNewLead(chatId, newOrder, product.name).catch(console.error)
    }

    // 6. Meta CAPI (Lead Event)
    if (product.pixel_fb_id && product.user_id) {
        const { data: integration } = await supabase
            .from('seller_integrations')
            .select('fb_access_token')
            .eq('user_id', product.user_id)
            .maybeSingle()

        if (integration?.fb_access_token) {
            sendFbCapiEvent({
                pixelId: product.pixel_fb_id,
                accessToken: integration.fb_access_token,
                eventName: 'Lead',
                eventId: eventId || undefined,
                sourceUrl: sourceUrl || undefined,
                clientIp: clientIp || undefined,
                userAgent: userAgent || undefined,
                customerPhone: cleanPhone,
                customerName: name,
                fbclid: fbclid || null,
                fbp: fbp || null,
                value: Number(product.price),
                currency: 'UZS',
                contentName: product.name,
                contentId: product.id
            }).catch(console.error)
        }
    }

    return { data: newOrder }
}

export async function finalizeOrder(
    orderId: string,
    region: string,
    paymentMethod: string,
    isPrepay = false,
    sourceUrl?: string
) {
    const supabase = await createClient()

    // 1. Fetch order & product
    const { data: order } = await supabase
        .from('orders')
        .select('*, products!inner(*, profiles!inner(telegram_chat_id))')
        .eq('id', orderId)
        .single()

    if (!order) {
        return { error: "Buyurtma topilmadi" }
    }

    const product = order.products
    const prepayAmount = product.prepay_amount ? Number(product.prepay_amount) : null
    const finalAmount = (isPrepay && prepayAmount) ? prepayAmount : Number(product.price)

    let newStatus = 'checkout_opened'
    let redirectUrl: string | null = null

    // Determine gateway & URL
    if (paymentMethod === 'cod') {
        newStatus = 'cod_pending'
    } else if (paymentMethod === 'click') {
        redirectUrl = generateClickPaymentUrl(orderId, finalAmount)
    } else if (paymentMethod === 'payme') {
        redirectUrl = generatePaymePaymentUrl(orderId, finalAmount)
    } else if (paymentMethod === 'uzum') {
        redirectUrl = generateUzumNasiyaUrl(orderId, finalAmount)
    }

    // Update order status
    const { data: updated, error } = await supabase.from('orders').update({
        address_region: region || null,
        payment_method: paymentMethod,
        amount: finalAmount,
        status: newStatus
    }).eq('id', orderId).select().single()

    if (error) {
        return { error: error.message }
    }

    // Telegram Notification
    const chatId = (product.profiles as any)?.telegram_chat_id || (product.profiles as any)?.[0]?.telegram_chat_id
    if (chatId) {
        if (paymentMethod === 'cod') {
            notifyCodOrder(chatId, updated, product.name).catch(console.error)
        }
    }

    return {
        data: updated,
        redirectUrl
    }
}
