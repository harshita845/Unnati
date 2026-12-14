import { useState, useEffect, useCallback, useMemo } from 'react'

interface DeliveryPartner {
    name?: string
    phone?: string
    profileImage?: string
    vehicleNumber?: string
}

interface DeliveryPartnerCardProps {
    partner: DeliveryPartner | null
    eta: number
    distance: number
    isTracking: boolean
    orderStatus?: string
    deliveryOtp?: string
    otpExpiryTime?: string | Date
    paymentMethod?: string
    paymentStatus?: string
    totalAmount?: number
    onCall?: () => void
    onMessage?: () => void
    onRefreshOtp?: () => void
    onPayOnline?: () => void
}

export default function DeliveryPartnerCard({
    partner,
    eta,
    distance,
    isTracking,
    orderStatus,
    deliveryOtp,
    otpExpiryTime,
    paymentMethod,
    paymentStatus,
    totalAmount,
    onCall,
    onRefreshOtp,
    onPayOnline
}: DeliveryPartnerCardProps) {
    const isCod = useMemo(() => {
        if (!paymentMethod) return false
        const pm = paymentMethod.toLowerCase()
        const isCash = pm.includes('cod') || pm.includes('cash')
        const isPaid = paymentStatus === 'Paid' || paymentStatus === 'COMPLETED' || paymentStatus === 'Success'
        return isCash && !isPaid
    }, [paymentMethod, paymentStatus])
    const [timeLeft, setTimeLeft] = useState<number>(() => {
        if (!otpExpiryTime) return 15 * 60
        const expiry = new Date(otpExpiryTime).getTime()
        const now = Date.now()
        return Math.max(0, Math.floor((expiry - now) / 1000))
    })
    const [isCopied, setIsCopied] = useState(false)
    const [isRequestingOtp, setIsRequestingOtp] = useState(false)

    // Calculate time left and countdown safely
    useEffect(() => {
        if (!otpExpiryTime) {
            setTimeLeft(15 * 60)
            return
        }

        const calculateTimeLeft = () => {
            const expiry = new Date(otpExpiryTime).getTime()
            const now = Date.now()
            const diff = Math.max(0, Math.floor((expiry - now) / 1000))
            setTimeLeft(diff)
        }

        calculateTimeLeft()
        const timer = setInterval(calculateTimeLeft, 1000)
        return () => clearInterval(timer)
    }, [otpExpiryTime])

    const handleRefreshClick = useCallback(async () => {
        if (!onRefreshOtp || isRequestingOtp) return
        setIsRequestingOtp(true)
        try {
            await onRefreshOtp()
        } finally {
            setTimeout(() => setIsRequestingOtp(false), 2000)
        }
    }, [onRefreshOtp, isRequestingOtp])

    const handleCopyOtp = useCallback(async () => {
        if (!deliveryOtp) return
        try {
            await navigator.clipboard.writeText(deliveryOtp)
            setIsCopied(true)
            setTimeout(() => setIsCopied(false), 2000)
        } catch (err) {
            console.error('Failed to copy OTP:', err)
        }
    }, [deliveryOtp])

    const formatTime = (seconds: number): string => {
        const mins = Math.floor(seconds / 60)
        const secs = seconds % 60
        return `${mins}:${secs.toString().padStart(2, '0')}`
    }

    // Clean partner name: separate main name and area if in brackets
    const parsedName = useMemo(() => {
        const raw = partner?.name || 'Delivery Partner'
        const match = raw.match(/^([^(]+)(\((.+)\))?$/)
        if (match) {
            return {
                main: match[1].trim(),
                area: match[3]?.trim() || ''
            }
        }
        return { main: raw, area: '' }
    }, [partner?.name])

    const isOutForDelivery = orderStatus === 'Out for Delivery' || orderStatus === 'Picked up'
    const isDelivered = orderStatus === 'Delivered'
    const isPreparing = !isOutForDelivery && !isDelivered

    // Distance text
    const distanceInfo = useMemo(() => {
        if (isPreparing) {
            return {
                value: 'At Store',
                unit: '',
                isDoorstep: false,
                full: 'Packing at store'
            }
        }
        if (!distance || distance <= 0) {
            // No distance yet (no GPS fix, or the address has no map location): don't claim "0 m"
            return { value: '—', unit: '', isDoorstep: false, full: 'On the way' }
        }
        if (distance < 50 && isOutForDelivery) {
            return { value: 'Here', unit: '', isDoorstep: true, full: 'At your doorstep' }
        }
        if (distance < 1000) {
            const m = Math.round(distance)
            return { value: `${m}`, unit: 'm', isDoorstep: false, full: `${m} m away` }
        }
        const km = (distance / 1000).toFixed(1)
        return { value: km, unit: 'km', isDoorstep: false, full: `${km} km away` }
    }, [distance, isPreparing, isOutForDelivery])

    // ETA text for the header
    const etaInfo = useMemo(() => {
        if (isPreparing) {
            const prepMins = eta && eta >= 5 ? Math.round(eta) : 12
            return {
                headline: `Arriving in about ${prepMins} mins`,
                subtitle: partner?.name ? 'Your order is being packed. Delivery partner is heading to the store.' : 'Your order is being packed at the store.',
            }
        }
        if (distanceInfo.isDoorstep) {
            return {
                headline: 'Your delivery partner has arrived',
                subtitle: 'Share the OTP below after checking your items.',
            }
        }
        const safeMins = Math.max(1, Math.round(eta || 1))
        const time = safeMins < 60
            ? `${safeMins} ${safeMins === 1 ? 'min' : 'mins'}`
            : `${Math.floor(safeMins / 60)} hr ${safeMins % 60} mins`
        return {
            headline: `Arriving in ${time}`,
            subtitle: distanceInfo.value === '—' ? 'Your order is on the way.' : `Your order is on the way · ${distanceInfo.full}`,
        }
    }, [eta, isPreparing, distanceInfo.isDoorstep, distanceInfo.full, distanceInfo.value, partner?.name])

    // Which step of the trip we are on: 0 packing, 1 on the way, 2 arrived
    const currentStep = isPreparing ? 0 : distanceInfo.isDoorstep || isDelivered ? 2 : 1
    const steps = ['Packed', 'On the way', 'Arrived']

    const otpDigits = deliveryOtp ? String(deliveryOtp).trim().split('') : []
    const initials = parsedName.main
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase())
        .join('') || 'DP'

    // Early return must come after every hook so the hook count is stable across renders
    if (!partner && !isTracking && !deliveryOtp) return null

    return (
        <div className="mx-3.5 sm:mx-4 mt-3 sm:mt-4 bg-white rounded-xl border border-neutral-200 overflow-hidden">
            {/* Header: when it arrives */}
            <div className="px-4 pt-4 pb-3">
                <h2 className="text-[17px] font-bold text-neutral-900 leading-snug">{etaInfo.headline}</h2>
                <p className="text-[13px] text-neutral-500 mt-0.5 leading-snug">{etaInfo.subtitle}</p>

                {isTracking && (
                    <div className="mt-3.5">
                        <div className="flex gap-1">
                            {steps.map((label, idx) => (
                                <div
                                    key={label}
                                    className={`h-1 flex-1 rounded-full ${idx <= currentStep ? 'bg-emerald-600' : 'bg-neutral-200'}`}
                                />
                            ))}
                        </div>
                        <div className="flex justify-between mt-1.5 text-[11px]">
                            {steps.map((label, idx) => (
                                <span
                                    key={label}
                                    className={idx === currentStep ? 'text-neutral-900 font-semibold' : 'text-neutral-400'}
                                >
                                    {label}
                                </span>
                            ))}
                        </div>
                    </div>
                )}
            </div>

            {/* Delivery partner */}
            {partner && (
                <div className="px-4 py-3 border-t border-neutral-100 flex items-center gap-3">
                    <div className="w-10 h-10 rounded-full bg-neutral-100 text-neutral-600 flex items-center justify-center overflow-hidden shrink-0 text-sm font-semibold">
                        {partner.profileImage ? (
                            <img src={partner.profileImage} alt={parsedName.main} className="w-full h-full object-cover" />
                        ) : (
                            initials
                        )}
                    </div>
                    <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-neutral-900 truncate">{parsedName.main}</p>
                        <p className="text-xs text-neutral-500 truncate">
                            Delivery partner{partner.vehicleNumber ? ` · ${partner.vehicleNumber}` : ''}
                        </p>
                    </div>
                    {partner.phone && onCall && (
                        <button
                            type="button"
                            onClick={onCall}
                            className="w-10 h-10 rounded-full border border-neutral-200 text-emerald-700 flex items-center justify-center shrink-0 active:bg-neutral-50"
                            title={`Call ${parsedName.main}`}
                            aria-label={`Call ${parsedName.main}`}
                        >
                            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
                            </svg>
                        </button>
                    )}
                </div>
            )}

            {/* Cash to keep ready */}
            {isCod && (
                <div className="px-4 py-2.5 border-t border-neutral-100 flex items-center justify-between text-sm">
                    <span className="text-neutral-600">Pay in cash on delivery</span>
                    <span className="font-semibold text-neutral-900">₹{Number(totalAmount || 0).toFixed(2)}</span>
                </div>
            )}

            {/* Delivery OTP */}
            {deliveryOtp && (
                <div className="px-4 py-3.5 border-t border-neutral-100 bg-neutral-50">
                    <div className="flex items-center justify-between">
                        <p className="text-xs text-neutral-500">Delivery OTP</p>
                        <p className={`text-xs ${timeLeft <= 0 ? 'text-red-600 font-medium' : timeLeft < 60 ? 'text-red-600' : 'text-neutral-400'}`}>
                            {timeLeft <= 0 ? 'Expired' : `Valid for ${formatTime(timeLeft)}`}
                        </p>
                    </div>

                    <div className="flex items-center justify-between mt-1">
                        <button
                            type="button"
                            onClick={handleCopyOtp}
                            className={`text-[28px] font-bold tracking-[0.3em] tabular-nums text-left ${timeLeft <= 0 ? 'text-neutral-400 line-through' : 'text-neutral-900'}`}
                            title="Copy OTP"
                            aria-label={`Delivery OTP ${otpDigits.join(' ')}. Tap to copy`}
                        >
                            {otpDigits.join('')}
                        </button>
                        <div className="flex items-center gap-3 text-[13px] font-medium">
                            <button type="button" onClick={handleCopyOtp} className="text-emerald-700">
                                {isCopied ? 'Copied' : 'Copy'}
                            </button>
                            {onRefreshOtp && (
                                <button
                                    type="button"
                                    onClick={handleRefreshClick}
                                    disabled={isRequestingOtp}
                                    className={`text-emerald-700 ${isRequestingOtp ? 'opacity-50' : ''}`}
                                >
                                    {isRequestingOtp ? 'Sending…' : 'New OTP'}
                                </button>
                            )}
                        </div>
                    </div>

                    <p className="text-xs text-neutral-500 mt-1.5">
                        Share this code with the delivery partner only after you have checked your items.
                    </p>
                </div>
            )}
        </div>
    )
}
