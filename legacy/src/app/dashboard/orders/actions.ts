'use server'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'
import { sendFbCapiEvent } from '@/utils/capi'

export async function updateOrderStatus(orderId: string, newStatus: string) {
    const supabase = await createClient()

    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return { error: 'Not authenticated' }

    // Fetch order & product
    const { data: order } = await supabase
        .from('orders')
        .select('*, products!inner(*)')
        .eq('id', orderId)
        .single()

    if (!order) {
        return { error: 'Order not found' }
    }

    const { error } = await supabase.from('orders').update({ status: newStatus }).eq('id', orderId)
    if (error) {
        return { error: error.message }
    }

    // Agar COD yetkazib berilib to'langan bo'lsa (cod_delivered yoki paid), Meta CAPI Purchase eventini jo'natamiz
    if (['paid', 'paid_full', 'cod_delivered'].includes(newStatus) && !order.paid_at) {
        await supabase.from('orders').update({ paid_at: new Date().toISOString() }).eq('id', orderId)

        const product = order.products
        if (product?.pixel_fb_id) {
            const { data: integration } = await supabase
                .from('seller_integrations')
                .select('fb_access_token')
                .eq('user_id', user.id)
                .maybeSingle()

            if (integration?.fb_access_token) {
                sendFbCapiEvent({
                    pixelId: product.pixel_fb_id,
                    accessToken: integration.fb_access_token,
                    eventName: 'Purchase',
                    eventId: order.fb_event_id || `purchase_${order.id}`,
                    customerPhone: order.customer_phone,
                    customerName: order.customer_name,
                    fbclid: order.fb_click_id,
                    value: Number(order.amount || product.price),
                    currency: 'UZS',
                    contentName: product.name,
                    contentId: product.id
                }).catch(console.error)
            }
        }
    }

    revalidatePath('/dashboard/orders')
    return { success: true }
}
