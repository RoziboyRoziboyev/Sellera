'use client'

import { useState } from 'react'
import { updateOrderStatus } from './actions'
import { toast } from 'sonner'
import { Phone, Download, CheckCircle2, Clock, Truck, XCircle, AlertCircle } from 'lucide-react'

export default function OrdersTable({ orders }: { orders: any[] }) {
    const [filter, setFilter] = useState('all')

    const filteredOrders = orders.filter(o => {
        if (filter === 'all') return true
        if (filter === 'lead') return ['lead', 'lead_captured'].includes(o.status)
        if (filter === 'paid') return ['paid', 'paid_full', 'paid_prepay', 'cod_delivered'].includes(o.status)
        if (filter === 'cod') return ['cod_pending'].includes(o.status)
        if (filter === 'abandoned') return ['abandoned'].includes(o.status)
        return o.status === filter
    })

    const handleStatusChange = async (id: string, status: string) => {
        toast.promise(updateOrderStatus(id, status), {
            loading: "Status yangilanmoqda...",
            success: "Buyurtma statusi o'zgartirildi!",
            error: "Xatolik yuz berdi"
        })
    }

    const exportCsv = () => {
        if (!orders.length) {
            toast.error("Eksport qilish uchun buyurtmalar yo'q")
            return
        }

        const headers = ["ID", "Sana", "Xaridor", "Telefon", "Mahsulot", "Summa", "To'lov usuli", "Status", "Manzil"]
        const rows = orders.map(o => [
            o.id.slice(0, 8),
            new Date(o.created_at).toLocaleString('uz-UZ'),
            `"${o.customer_name}"`,
            `"${o.customer_phone}"`,
            `"${o.products?.name || ''}"`,
            o.amount || o.products?.price || 0,
            o.payment_method || '',
            o.status,
            `"${o.address_region || ''}"`
        ])

        const csvContent = "data:text/csv;charset=utf-8," + [headers.join(','), ...rows.map(r => r.join(','))].join('\n')
        const encodedUri = encodeURI(csvContent)
        const link = document.createElement("a")
        link.setAttribute("href", encodedUri)
        link.setAttribute("download", `sellera_orders_${Date.now()}.csv`)
        document.body.appendChild(link)
        link.click()
        document.body.removeChild(link)
        toast.success("CSV fayl yuklab olindi")
    }

    return (
        <div className="space-y-4">
            {/* Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-2">
                <div className="flex gap-2 overflow-x-auto pb-1 max-w-full">
                    {[
                        { key: 'all', label: 'Barchasi' },
                        { key: 'lead', label: '🟡 Yangi Lidlar' },
                        { key: 'paid', label: '🟢 To\'langan' },
                        { key: 'cod', label: '📦 COD Yetkazish' },
                        { key: 'abandoned', label: '🔴 Tashlab ketilgan' },
                    ].map(f => (
                        <button
                            key={f.key}
                            onClick={() => setFilter(f.key)}
                            className={`px-3.5 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-all ${filter === f.key ? 'bg-neutral-900 text-white shadow-sm' : 'bg-white border border-neutral-200 text-neutral-600 hover:bg-neutral-50'}`}
                        >
                            {f.label}
                        </button>
                    ))}
                </div>

                <button 
                    onClick={exportCsv} 
                    className="inline-flex items-center gap-1.5 bg-white border border-neutral-200 hover:bg-neutral-50 text-neutral-700 text-xs font-bold px-3.5 py-2 rounded-xl transition shadow-xs"
                >
                    <Download className="w-3.5 h-3.5 text-neutral-500" /> Excel (CSV) yuklab olish
                </button>
            </div>

            {/* Orders Table */}
            <div className="bg-white rounded-2xl shadow-xs border border-neutral-200 overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                        <thead className="text-[11px] text-neutral-500 bg-neutral-50/80 uppercase font-bold border-b border-neutral-200">
                            <tr>
                                <th className="px-5 py-3.5">Mijoz / Mahsulot</th>
                                <th className="px-5 py-3.5">Telefon</th>
                                <th className="px-5 py-3.5">Summa & To'lov</th>
                                <th className="px-5 py-3.5">Holati</th>
                                <th className="px-5 py-3.5">Sana</th>
                                <th className="px-5 py-3.5 text-right">Qo'ng'iroq</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-neutral-100">
                            {filteredOrders.length === 0 && (
                                <tr>
                                    <td colSpan={6} className="px-6 py-12 text-center text-neutral-400 font-medium">
                                        Ushbu bo'limda buyurtmalar mavjud emas
                                    </td>
                                </tr>
                            )}
                            {filteredOrders.map(order => (
                                <tr key={order.id} className="hover:bg-neutral-50/60 transition">
                                    <td className="px-5 py-3.5">
                                        <div className="font-bold text-neutral-900">{order.customer_name}</div>
                                        <div className="text-[11px] text-neutral-500 mt-0.5">{order.products?.name}</div>
                                    </td>
                                    <td className="px-5 py-3.5">
                                        <a href={`tel:${order.customer_phone}`} className="inline-flex items-center gap-1 text-emerald-600 font-mono font-bold bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-100 hover:bg-emerald-100 transition">
                                            <Phone className="w-3 h-3" /> {order.customer_phone}
                                        </a>
                                    </td>
                                    <td className="px-5 py-3.5">
                                        <div className="font-bold text-neutral-900">
                                            {(order.amount || order.products?.price || 0).toLocaleString()} UZS
                                        </div>
                                        <div className="text-[10px] text-neutral-400 uppercase mt-0.5">
                                            {order.payment_method || 'Tanlanmagan'}
                                        </div>
                                    </td>
                                    <td className="px-5 py-3.5">
                                        <select
                                            value={order.status}
                                            onChange={e => handleStatusChange(order.id, e.target.value)}
                                            className={`text-xs font-bold rounded-lg px-2.5 py-1 border focus:outline-none focus:ring-1 focus:ring-emerald-500 ${
                                                ['paid', 'paid_full', 'cod_delivered'].includes(order.status)
                                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                    : order.status === 'abandoned'
                                                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                                                    : order.status === 'cod_pending'
                                                    ? 'bg-amber-50 text-amber-700 border-amber-200'
                                                    : 'bg-neutral-100 text-neutral-700 border-neutral-200'
                                            }`}
                                        >
                                            <option value="lead_captured">🟡 Yangi lid</option>
                                            <option value="checkout_opened">🔵 To'lov sahifasida</option>
                                            <option value="paid_full">🟢 To'liq to'landi</option>
                                            <option value="paid_prepay">🔵 Predoplata qilindi</option>
                                            <option value="cod_pending">📦 Yetkazganda (Kutilmoqda)</option>
                                            <option value="cod_delivered">🚚 Yetkazildi & To'landi (CAPI)</option>
                                            <option value="cod_returned">↩️ Qaytarildi / Rad etildi</option>
                                            <option value="abandoned">🔴 Tashlab ketilgan</option>
                                            <option value="cancelled">⚫️ Bekor qilingan</option>
                                        </select>
                                    </td>
                                    <td className="px-5 py-3.5 text-neutral-400 text-[11px] whitespace-nowrap">
                                        {new Date(order.created_at).toLocaleDateString('uz-UZ', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                                    </td>
                                    <td className="px-5 py-3.5 text-right whitespace-nowrap">
                                        <a href={`tel:${order.customer_phone}`} className="inline-flex items-center gap-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-3 py-1.5 rounded-lg text-xs transition shadow-xs">
                                            Qo'ng'iroq
                                        </a>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    )
}
