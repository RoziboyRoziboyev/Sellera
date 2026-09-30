export async function sendTelegramMessage(chatId: string | null | undefined, message: string): Promise<boolean> {
    const botToken = process.env.TELEGRAM_BOT_TOKEN

    if (!botToken || !chatId) {
        console.warn("[Telegram Mock] (No token or chat ID configured)\n", message)
        return false
    }

    try {
        const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                chat_id: chatId,
                text: message,
                parse_mode: 'HTML',
                disable_web_page_preview: true
            })
        })

        if (!res.ok) {
            console.error("[Telegram API Error]:", await res.text())
            return false
        }

        return true
    } catch (error) {
        console.error("[Telegram Error]:", error)
        return false
    }
}

export function formatSum(amount?: number | null): string {
    if (!amount) return "0 so'm"
    return `${Math.round(amount).toLocaleString('uz-UZ').replace(/,/g, ' ')} so'm`
}

export async function notifyNewLead(chatId: string, order: any, productName: string) {
    const msg = (
        `🟡 <b>Yangi lid keldi! (1-qadam)</b>\n\n` +
        `👤 <b>Mijoz:</b> ${order.customer_name}\n` +
        `📞 <b>Telefon:</b> <a href="tel:${order.customer_phone}">${order.customer_phone}</a>\n` +
        `🛍 <b>Mahsulot:</b> ${productName}\n\n` +
        `<i>Xaridor to'lov sahifasiga o'tmoqda...</i>`
    )
    return sendTelegramMessage(chatId, msg)
}

export async function notifyPaidOrder(chatId: string, order: any, productName: string, isPrepay = false) {
    const mode = isPrepay ? "Oldindan to'lov (Predoplata)" : "To'liq to'lov"
    const msg = (
        `✅ <b>To'lov qabul qilindi! (${mode})</b>\n\n` +
        `👤 <b>Mijoz:</b> ${order.customer_name}\n` +
        `📞 <b>Telefon:</b> <a href="tel:${order.customer_phone}">${order.customer_phone}</a>\n` +
        `🛍 <b>Mahsulot:</b> ${productName}\n` +
        `💳 <b>To'lov:</b> ${(order.payment_method || 'Karta').toUpperCase()}\n` +
        `💰 <b>Summa:</b> ${formatSum(order.amount)}\n\n` +
        `🎉 <i>Buyurtmani yetkazib berishga tayyorlang!</i>`
    )
    return sendTelegramMessage(chatId, msg)
}

export async function notifyCorrectedPaidOrder(chatId: string, order: any, productName: string) {
    const msg = (
        `🚨 <b>DIQQAT! #${order.id.slice(0, 8)} buyurtma to'landi!</b>\n\n` +
        `✅ <i>Xaridor ${order.customer_name} to'lovni kechroq muvaffaqiyatli amalga oshirdi.</i>\n\n` +
        `👤 <b>Mijoz:</b> ${order.customer_name}\n` +
        `📞 <b>Telefon:</b> <a href="tel:${order.customer_phone}">${order.customer_phone}</a>\n` +
        `💰 <b>Summa:</b> ${formatSum(order.amount)}\n\n` +
        `🛑 <b>Qo'ng'iroq qilish shart emas — to'lov qabul qilindi!</b>`
    )
    return sendTelegramMessage(chatId, msg)
}

export async function notifyCodOrder(chatId: string, order: any, productName: string) {
    const msg = (
        `📦 <b>Yangi buyurtma (Yetkazganda to'lash / COD)</b>\n\n` +
        `👤 <b>Mijoz:</b> ${order.customer_name}\n` +
        `📞 <b>Telefon:</b> <a href="tel:${order.customer_phone}">${order.customer_phone}</a>\n` +
        `🛍 <b>Mahsulot:</b> ${productName}\n` +
        `📍 <b>Viloyat:</b> ${order.address_region || 'Kiritilmagan'}\n` +
        `💰 <b>Summa:</b> ${formatSum(order.amount)}\n\n` +
        `📞 <i>Mijoz bilan manzilni aniqlashtirish uchun bog'laning!</i>`
    )
    return sendTelegramMessage(chatId, msg)
}
