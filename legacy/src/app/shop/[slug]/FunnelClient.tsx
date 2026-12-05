'use client'

import { useState, useEffect } from 'react'
import { captureLead, finalizeOrder } from './actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from 'sonner'
import { ShieldCheck, Truck, Clock, CheckCircle2, ChevronRight, Lock } from 'lucide-react'

export default function FunnelClient({ product }: { product: any }) {
    const [step, setStep] = useState<1 | 2 | 3>(1)
    const [name, setName] = useState('')
    const [phone, setPhone] = useState('+998')
    const [region, setRegion] = useState('')
    const [paymentMethod, setPaymentMethod] = useState<'click' | 'payme' | 'uzum' | 'cod'>('click')
    const [isPrepay, setIsPrepay] = useState(false)

    const [orderId, setOrderId] = useState<string | null>(null)
    const [loading, setLoading] = useState(false)

    // Countdown Timer (15 mins)
    const [timeLeft, setTimeLeft] = useState(15 * 60)
    useEffect(() => {
        const timer = setInterval(() => {
            setTimeLeft(prev => (prev > 0 ? prev - 1 : 15 * 60))
        }, 1000)
        return () => clearInterval(timer)
    }, [])

    const minutes = Math.floor(timeLeft / 60).toString().padStart(2, '0')
    const seconds = (timeLeft % 60).toString().padStart(2, '0')

    // URL parameters & _fbp cookie
    const getTrackingParams = () => {
        if (typeof window === 'undefined') return {}
        const urlParams = new URLSearchParams(window.location.search)
        const fbclid = urlParams.get('fbclid')
        
        // Match _fbp cookie
        const matchFbp = document.cookie.match(/_fbp=([^;]+)/)
        const fbp = matchFbp ? matchFbp[1] : null

        return { fbclid, fbp, sourceUrl: window.location.href }
    }

    const handleLeadSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        setLoading(true)

        const eventId = `lead_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`

        // Client Pixel
        if (typeof window !== 'undefined' && (window as any).fbq && product.pixel_fb_id) {
            (window as any).fbq('track', 'Lead', {
                content_name: product.name,
                value: Number(product.price),
                currency: 'UZS'
            }, { eventID: eventId })
        }

        const { fbclid, fbp, sourceUrl } = getTrackingParams()

        const res = await captureLead(
            product.id,
            name,
            phone,
            fbclid,
            fbp,
            eventId,
            undefined,
            navigator.userAgent,
            sourceUrl
        )

        if (res.error) {
            toast.error(res.error)
            setLoading(false)
            return
        }

        if (res.data?.id) {
            setOrderId(res.data.id)
            setStep(2)
        }
        setLoading(false)
    }

    const handleFinalize = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!orderId) return
        setLoading(true)

        const res = await finalizeOrder(orderId, region, paymentMethod, isPrepay)
        if (res.error) {
            toast.error(res.error)
            setLoading(false)
            return
        }

        if (res.redirectUrl) {
            window.location.href = res.redirectUrl
            return
        }

        setStep(3)
        setLoading(false)
    }

    const fullPrice = Number(product.price || 0)
    const prepayPrice = product.prepay_amount ? Number(product.prepay_amount) : 0
    const currentPrice = isPrepay && prepayPrice ? prepayPrice : fullPrice

    return (
        <div className="min-h-screen bg-neutral-100 flex justify-center pb-24 font-sans">
            <div className="w-full max-w-md bg-white shadow-2xl overflow-hidden self-start sm:mt-10 sm:rounded-3xl border border-neutral-200/60">
                {/* Top Announcement */}
                <div className="bg-neutral-900 text-white text-center py-2 px-4 text-xs font-semibold flex items-center justify-center gap-1.5">
                    <span className="text-amber-400 font-bold">🔥 Aksiya:</span> Bugun buyurtma bering va chegirmaga ega bo'ling!
                </div>

                {/* Hero Product Image */}
                <div className="relative h-72 bg-neutral-200 overflow-hidden">
                    {product.image_url ? (
                        <img src={product.image_url} alt={product.name} className="w-full h-full object-cover" />
                    ) : (
                        <div className="flex flex-col items-center justify-center h-full text-neutral-400 gap-2">
                            <span className="text-4xl">🛍️</span>
                            <span className="font-semibold text-sm">{product.name}</span>
                        </div>
                    )}
                    <div className="absolute top-3 left-3 bg-red-600 text-white font-black text-xs px-3 py-1.5 rounded-lg shadow-md">
                        -20% CHEGIRMA
                    </div>
                </div>

                <div className="p-6">
                    {/* Title & Pricing */}
                    <div className="mb-4 text-center pb-4 border-b border-neutral-100">
                        <div className="flex items-center justify-center gap-1 text-amber-500 text-sm font-bold mb-1">
                            ★★★★★ <span className="text-neutral-500 text-xs font-normal">(240+ xaridor)</span>
                        </div>
                        <h1 className="text-xl font-bold text-neutral-900 leading-tight">{product.name}</h1>
                        <div className="flex items-baseline justify-center gap-2 mt-2">
                            <span className="text-red-600 font-extrabold text-2xl tracking-tight">
                                {fullPrice.toLocaleString('uz-UZ').replace(/,/g, ' ')} UZS
                            </span>
                            {product.old_price && (
                                <span className="text-neutral-400 text-sm line-through">
                                    {Number(product.old_price).toLocaleString('uz-UZ').replace(/,/g, ' ')} UZS
                                </span>
                            )}
                        </div>
                    </div>

                    {/* Step 1: Lead Capture Form */}
                    {step === 1 && (
                        <div className="space-y-5 animate-in fade-in duration-300">
                            {/* Live Countdown Timer */}
                            <div className="bg-rose-50 border border-rose-200/80 rounded-2xl p-3 flex items-center justify-between">
                                <div className="text-xs font-bold text-rose-700 flex items-center gap-1.5">
                                    <Clock className="w-4 h-4 text-rose-600" />
                                    <span>Aksiya tugashiga qoldi:</span>
                                </div>
                                <div className="flex items-center gap-1 font-mono font-bold text-xs">
                                    <span className="bg-rose-600 text-white px-2 py-1 rounded-md">{minutes}</span>
                                    <span className="text-rose-600">:</span>
                                    <span className="bg-rose-600 text-white px-2 py-1 rounded-md">{seconds}</span>
                                </div>
                            </div>

                            {/* Social Proof */}
                            <div className="text-xs text-neutral-600 font-medium text-center">
                                <b>1 342 kishi</b> bugun ko'rdi · <b className="text-emerald-600">89 kishi</b> buyurtma berdi
                            </div>

                            <p className="text-neutral-600 text-xs leading-relaxed whitespace-pre-line text-center">
                                {product.description || "Yuqori sifatli original mahsulot. O'zbekiston bo'ylab tezkor yetkazib berish kafolatlanadi."}
                            </p>

                            <form onSubmit={handleLeadSubmit} className="space-y-4 pt-2">
                                <div className="space-y-1.5">
                                    <Label htmlFor="name" className="text-neutral-700 text-xs font-bold">Ism va Familiyangiz *</Label>
                                    <Input 
                                        id="name" 
                                        value={name} 
                                        onChange={e => setName(e.target.value)} 
                                        required 
                                        placeholder="Sardor Aliyev" 
                                        className="h-12 rounded-xl text-sm" 
                                    />
                                </div>
                                <div className="space-y-1.5">
                                    <Label htmlFor="phone" className="text-neutral-700 text-xs font-bold">Telefon raqamingiz *</Label>
                                    <Input 
                                        id="phone" 
                                        value={phone} 
                                        onChange={e => setPhone(e.target.value)} 
                                        required 
                                        placeholder="+998 90 123 45 67" 
                                        className="h-12 rounded-xl font-mono text-sm tracking-wide" 
                                    />
                                </div>

                                <Button 
                                    type="submit" 
                                    className="w-full h-14 text-base bg-emerald-600 hover:bg-emerald-700 shadow-xl shadow-emerald-600/25 rounded-2xl font-bold flex items-center justify-center gap-2" 
                                    disabled={loading}
                                >
                                    {loading ? "Qabul qilinmoqda..." : "👉 To'lov usulini tanlash (2-qadam)"}
                                </Button>

                                <div className="flex items-center justify-center gap-6 pt-2 text-neutral-500 text-xs">
                                    <div className="flex items-center gap-1.5"><ShieldCheck className="w-4 h-4 text-emerald-600" /> 1 yil kafolat</div>
                                    <div className="flex items-center gap-1.5"><Truck className="w-4 h-4 text-emerald-600" /> 24 soatda yetkazish</div>
                                </div>
                            </form>
                        </div>
                    )}

                    {/* Step 2: Instant Payment Selection */}
                    {step === 2 && (
                        <form onSubmit={handleFinalize} className="space-y-5 animate-in fade-in slide-in-from-right-6 duration-300">
                            <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3 text-xs text-emerald-800 font-semibold text-center flex items-center justify-center gap-1.5">
                                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                                <span>Ma'lumotlaringiz qabul qilindi! To'lov usulini tanlang:</span>
                            </div>

                            {/* Prepay Toggle */}
                            {prepayPrice > 0 && (
                                <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3.5 flex items-center justify-between text-xs">
                                    <label className="flex items-center gap-2.5 font-bold text-amber-900 cursor-pointer">
                                        <input 
                                            type="checkbox" 
                                            checked={isPrepay} 
                                            onChange={e => setIsPrepay(e.target.checked)}
                                            className="w-4 h-4 rounded text-emerald-600" 
                                        />
                                        Oldindan to'lov (Predoplata): {prepayPrice.toLocaleString()} UZS
                                    </label>
                                </div>
                            )}

                            {/* Payment Options (Click, Payme, Uzum Nasiya, COD) */}
                            <div className="space-y-2.5">
                                <Label className="text-neutral-700 text-xs font-bold">To'lov turini tanlang</Label>
                                
                                <div 
                                    onClick={() => setPaymentMethod('click')}
                                    className={`border-2 p-3.5 rounded-2xl cursor-pointer transition-all flex items-center justify-between ${paymentMethod === 'click' ? 'border-emerald-600 bg-emerald-50/60 shadow-sm' : 'border-neutral-200 bg-white hover:border-neutral-300'}`}
                                >
                                    <div className="flex items-center gap-3">
                                        <div className="w-10 h-7 rounded bg-white border border-neutral-200 flex items-center justify-center text-xs font-bold text-blue-600">Click</div>
                                        <div>
                                            <div className="font-bold text-xs text-neutral-900">Click to'lov</div>
                                            <div className="text-[11px] text-neutral-500">Karta yoki Click ilovasidan bir zumda</div>
                                        </div>
                                    </div>
                                    <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${paymentMethod === 'click' ? 'border-emerald-600 bg-emerald-600' : 'border-neutral-300'}`}>
                                        {paymentMethod === 'click' && <div className="w-2 h-2 rounded-full bg-white" />}
                                    </div>
                                </div>

                                <div 
                                    onClick={() => setPaymentMethod('payme')}
                                    className={`border-2 p-3.5 rounded-2xl cursor-pointer transition-all flex items-center justify-between ${paymentMethod === 'payme' ? 'border-emerald-600 bg-emerald-50/60 shadow-sm' : 'border-neutral-200 bg-white hover:border-neutral-300'}`}
                                >
                                    <div className="flex items-center gap-3">
                                        <div className="w-10 h-7 rounded bg-white border border-neutral-200 flex items-center justify-center text-xs font-bold text-teal-600">Payme</div>
                                        <div>
                                            <div className="font-bold text-xs text-neutral-900">Payme to'lov</div>
                                            <div className="text-[11px] text-neutral-500">Uzcard / Humo karta bilan to'lash</div>
                                        </div>
                                    </div>
                                    <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${paymentMethod === 'payme' ? 'border-emerald-600 bg-emerald-600' : 'border-neutral-300'}`}>
                                        {paymentMethod === 'payme' && <div className="w-2 h-2 rounded-full bg-white" />}
                                    </div>
                                </div>

                                <div 
                                    onClick={() => setPaymentMethod('uzum')}
                                    className={`border-2 p-3.5 rounded-2xl cursor-pointer transition-all flex items-center justify-between ${paymentMethod === 'uzum' ? 'border-emerald-600 bg-emerald-50/60 shadow-sm' : 'border-neutral-200 bg-white hover:border-neutral-300'}`}
                                >
                                    <div className="flex items-center gap-3">
                                        <div className="w-10 h-7 rounded bg-white border border-neutral-200 flex items-center justify-center text-xs font-bold text-purple-600">Uzum</div>
                                        <div>
                                            <div className="font-bold text-xs text-neutral-900">Uzum Nasiya</div>
                                            <div className="text-[11px] text-neutral-500">3, 6 yoki 12 oyga bo'lib to'lash</div>
                                        </div>
                                    </div>
                                    <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${paymentMethod === 'uzum' ? 'border-emerald-600 bg-emerald-600' : 'border-neutral-300'}`}>
                                        {paymentMethod === 'uzum' && <div className="w-2 h-2 rounded-full bg-white" />}
                                    </div>
                                </div>

                                <div 
                                    onClick={() => setPaymentMethod('cod')}
                                    className={`border-2 p-3.5 rounded-2xl cursor-pointer transition-all flex items-center justify-between ${paymentMethod === 'cod' ? 'border-emerald-600 bg-emerald-50/60 shadow-sm' : 'border-neutral-200 bg-white hover:border-neutral-300'}`}
                                >
                                    <div className="flex items-center gap-3">
                                        <div className="w-10 h-7 rounded bg-white border border-neutral-200 flex items-center justify-center text-xs">🚚</div>
                                        <div>
                                            <div className="font-bold text-xs text-neutral-900">Yetkazib berganda to'lash</div>
                                            <div className="text-[11px] text-neutral-500">Mahsulotni qo'lingizga olganda naqd yoki karta</div>
                                        </div>
                                    </div>
                                    <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${paymentMethod === 'cod' ? 'border-emerald-600 bg-emerald-600' : 'border-neutral-300'}`}>
                                        {paymentMethod === 'cod' && <div className="w-2 h-2 rounded-full bg-white" />}
                                    </div>
                                </div>
                            </div>

                            <Button 
                                type="submit" 
                                className="w-full h-14 text-base bg-emerald-600 hover:bg-emerald-700 shadow-xl shadow-emerald-600/25 rounded-2xl font-bold" 
                                disabled={loading}
                            >
                                {loading ? "Biroz kuting..." : `To'lovni tasdiqlash (${currentPrice.toLocaleString()} UZS)`}
                            </Button>
                        </form>
                    )}

                    {/* Step 3: Thanks Page */}
                    {step === 3 && (
                        <div className="text-center py-6 space-y-4 animate-in zoom-in-95 duration-300">
                            <div className="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto text-3xl">
                                🎉
                            </div>
                            <h2 className="text-2xl font-black text-neutral-900">Rahmat, {name}!</h2>
                            <p className="text-neutral-600 text-xs leading-relaxed max-w-xs mx-auto">
                                Buyurtmangiz qabul qilindi. Tez orada operatorimiz siz bilan bog'lanadi.
                            </p>
                            <div className="bg-neutral-50 p-4 rounded-2xl border border-neutral-100 text-left text-xs space-y-1.5 text-neutral-700">
                                <div className="flex justify-between"><span>Mahsulot:</span><b className="text-neutral-900">{product.name}</b></div>
                                <div className="flex justify-between"><span>Telefon:</span><b>{phone}</b></div>
                                <div className="flex justify-between"><span>Summa:</span><b className="text-emerald-600">{currentPrice.toLocaleString()} UZS</b></div>
                                <div className="flex justify-between"><span>To'lov usuli:</span><b className="uppercase">{paymentMethod}</b></div>
                            </div>
                        </div>
                    )}

                    {/* Legal Footer for Click & Payme Moderation */}
                    <div className="mt-8 pt-4 border-t border-neutral-100 text-[11px] text-neutral-400 text-center space-y-1.5">
                        <div className="flex justify-center gap-3">
                            <a href="/oferta" target="_blank" className="text-emerald-600 font-semibold hover:underline">Ommaviy Oferta</a>
                            <span>·</span>
                            <a href="/maxfiylik" target="_blank" className="text-emerald-600 font-semibold hover:underline">Maxfiylik Siyosati</a>
                        </div>
                        <div>Sotuvchi: "Sellera E-commerce" MCHJ | STIR: 309 884 125</div>
                        <div className="flex items-center justify-center gap-1 text-[10px] text-neutral-400">
                            <Lock className="w-3 h-3" /> 256-bit SSL shifrlash orqali to'lov xavfsizligi kafolatlangan
                        </div>
                    </div>
                </div>
            </div>
        </div>
    )
}
