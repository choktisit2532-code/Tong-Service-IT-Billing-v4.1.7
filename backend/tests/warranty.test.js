const test = require('node:test');
const assert = require('node:assert/strict');
const { parseWarrantyDuration, calculateWarrantyStatus } = require('../src/utils/warranty');

test('parseWarrantyDuration handles Thai and English periods', () => {
    assert.deepEqual(parseWarrantyDuration('1 ปี'), { type: 'DURATION', months: 12, days: 0, label: '1 ปี' });
    assert.deepEqual(parseWarrantyDuration('6 เดือน'), { type: 'DURATION', months: 6, days: 0, label: '6 เดือน' });
    assert.deepEqual(parseWarrantyDuration('30 วัน'), { type: 'DURATION', months: 0, days: 30, label: '30 วัน' });
    assert.deepEqual(parseWarrantyDuration('1 ปี 6 เดือน'), { type: 'DURATION', months: 18, days: 0, label: '1 ปี 6 เดือน' });
    assert.equal(parseWarrantyDuration('ตลอดชีพ').type, 'LIFETIME');
    assert.equal(parseWarrantyDuration('ไม่มีประกัน').type, 'NONE');
});

test('calculateWarrantyStatus detects active, expiring soon, and expired warranties', () => {
    const active = calculateWarrantyStatus('2026-01-01', '1 ปี', '2026-06-01');
    assert.equal(active.status, 'ACTIVE');
    assert.equal(active.end_date, '2027-01-01');
    assert.ok(active.days_remaining > 30);

    const expiring = calculateWarrantyStatus('2026-01-01', '6 เดือน', '2026-06-20');
    assert.equal(expiring.status, 'EXPIRING_SOON');
    assert.equal(expiring.end_date, '2026-07-01');
    assert.equal(expiring.days_remaining, 11);

    const expired = calculateWarrantyStatus('2025-01-01', '1 ปี', '2026-06-01');
    assert.equal(expired.status, 'EXPIRED');
    assert.equal(expired.end_date, '2026-01-01');
    assert.ok(expired.days_remaining < 0);
});
