/**
 * แปลงข้อความระยะเวลารับประกันภาษาไทย/อังกฤษ และคำนวณวันหมดประกัน
 * รองรับรูปแบบ เช่น: "1 ปี", "2 ปี", "6 เดือน", "3 เดือน", "30 วัน", "7 วัน", "1Y", "6M", "30D", "ตลอดชีพ", "ไม่มี"
 */
function parseWarrantyDuration(warrantyText) {
    if (!warrantyText) return null;
    const raw = String(warrantyText).trim();
    if (!raw) return null;

    const lower = raw.toLowerCase();
    if (/(ไม่มี|ไม่รับประกัน|none|no\s*warranty|^-+$|^0$)/i.test(lower)) {
        return { type: 'NONE', label: raw };
    }
    if (/(ตลอดชีพ|ตลอดอายุ|lifetime|lt\b)/i.test(lower)) {
        return { type: 'LIFETIME', label: raw };
    }

    let years = 0;
    let months = 0;
    let days = 0;

    const yearMatch = lower.match(/(\d+(?:\.\d+)?)\s*(?:ปี|years?|yrs?|y\b)/i);
    if (yearMatch) years = parseFloat(yearMatch[1]);

    const monthMatch = lower.match(/(\d+(?:\.\d+)?)\s*(?:เดือน|months?|mos?|m\b)/i);
    if (monthMatch) months = parseFloat(monthMatch[1]);

    const weekMatch = lower.match(/(\d+(?:\.\d+)?)\s*(?:สัปดาห์|อาทิตย์|weeks?|w\b)/i);
    if (weekMatch) days += Math.round(parseFloat(weekMatch[1]) * 7);

    const dayMatch = lower.match(/(\d+(?:\.\d+)?)\s*(?:วัน|days?|d\b)/i);
    if (dayMatch) days += Math.round(parseFloat(dayMatch[1]));

    if (years === 0 && months === 0 && days === 0) {
        return { type: 'UNKNOWN', label: raw };
    }

    // Handle fractional years (e.g. 1.5 ปี -> 1 ปี 6 เดือน)
    const wholeYears = Math.floor(years);
    const extraMonths = Math.round((years - wholeYears) * 12);
    const totalMonths = wholeYears * 12 + Math.floor(months) + extraMonths;
    const extraDays = Math.round((months - Math.floor(months)) * 30);

    return {
        type: 'DURATION',
        months: totalMonths,
        days: days + extraDays,
        label: raw
    };
}

function toIsoDateOnly(dateInput) {
    if (!dateInput) return null;
    if (dateInput instanceof Date) {
        if (Number.isNaN(dateInput.getTime())) return null;
        return dateInput.toISOString().slice(0, 10);
    }
    const str = String(dateInput).trim();
    const match = str.match(/^(\d{4}-\d{2}-\d{2})/);
    if (match) return match[1];
    const parsed = new Date(str);
    if (Number.isNaN(parsed.getTime())) return null;
    return parsed.toISOString().slice(0, 10);
}

function addDurationToDate(startIso, duration) {
    const [y, m, d] = startIso.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (duration.months) {
        dt.setUTCMonth(dt.getUTCMonth() + duration.months);
    }
    if (duration.days) {
        dt.setUTCDate(dt.getUTCDate() + duration.days);
    }
    return dt.toISOString().slice(0, 10);
}

function calculateWarrantyStatus(startDateInput, warrantyPeriod, nowDateInput = new Date()) {
    const startDate = toIsoDateOnly(startDateInput);
    const todayIso = toIsoDateOnly(nowDateInput) || new Date().toISOString().slice(0, 10);
    const parsed = parseWarrantyDuration(warrantyPeriod);

    if (!parsed) {
        return {
            status: 'UNSPECIFIED',
            status_label: 'ไม่ระบุประกัน',
            start_date: startDate,
            end_date: null,
            days_remaining: null
        };
    }

    if (parsed.type === 'NONE') {
        return {
            status: 'NONE',
            status_label: 'ไม่มีประกัน',
            start_date: startDate,
            end_date: null,
            days_remaining: null
        };
    }

    if (parsed.type === 'LIFETIME') {
        return {
            status: 'LIFETIME',
            status_label: 'รับประกันตลอดชีพ',
            start_date: startDate,
            end_date: null,
            days_remaining: null
        };
    }

    if (parsed.type === 'UNKNOWN' || !startDate) {
        return {
            status: 'UNSPECIFIED',
            status_label: parsed.label || 'ไม่ระบุเงื่อนไข',
            start_date: startDate,
            end_date: null,
            days_remaining: null
        };
    }

    const endDate = addDurationToDate(startDate, parsed);
    const msPerDay = 24 * 60 * 60 * 1000;
    const todayUtc = Date.parse(`${todayIso}T00:00:00Z`);
    const endUtc = Date.parse(`${endDate}T00:00:00Z`);
    const daysRemaining = Math.round((endUtc - todayUtc) / msPerDay);

    if (daysRemaining < 0) {
        return {
            status: 'EXPIRED',
            status_label: 'หมดประกันแล้ว',
            start_date: startDate,
            end_date: endDate,
            days_remaining: daysRemaining
        };
    }

    if (daysRemaining <= 30) {
        return {
            status: 'EXPIRING_SOON',
            status_label: `ใกล้หมดประกัน (เหลือ ${daysRemaining} วัน)`,
            start_date: startDate,
            end_date: endDate,
            days_remaining: daysRemaining
        };
    }

    return {
        status: 'ACTIVE',
        status_label: `อยู่ในประกัน (เหลือ ${daysRemaining} วัน)`,
        start_date: startDate,
        end_date: endDate,
        days_remaining: daysRemaining
    };
}

module.exports = {
    parseWarrantyDuration,
    calculateWarrantyStatus
};
