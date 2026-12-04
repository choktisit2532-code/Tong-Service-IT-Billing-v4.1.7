const express = require('express');
const pool = require('../config/db');
const authenticate = require('../middleware/auth');
const authorize = require('../middleware/authorize');
const validate = require('../middleware/validate');
const asyncHandler = require('../utils/async-handler');
const AppError = require('../utils/app-error');
const { embroideryOrderCreateSchema, embroideryOrderUpdateSchema } = require('../validators/schemas');
const { formatPeriod, formatDocumentNumber } = require('../utils/document-number');
const { money } = require('../utils/money');
const { clearCache } = require('../utils/cache');
const roundMoney = (val) => money(val).toNumber();

const DEFAULT_EMBROIDERY_RATES = {
    name_price: 40,
    abbr_price: 20,
    code_price: 0,
    star_price: 10,
    stripe_price: 10,
    crest_price: 50,
    remove_price: 20
};

const router = express.Router();
router.use(authenticate);

async function nextEmbroideryNumber(client, orderDate) {
    const periodKey = formatPeriod(orderDate, 'BYYMM');
    const type = 'EM';
    const result = await client.query(
        `INSERT INTO document_counters (document_type, period_key, last_number)
         VALUES ($1, $2, 1)
         ON CONFLICT (document_type, period_key)
         DO UPDATE SET last_number = document_counters.last_number + 1, updated_at = NOW()
         RETURNING last_number`,
        [type, periodKey]
    );
    const sequence = result.rows[0].last_number;
    return formatDocumentNumber({
        config: { prefix: 'EM', digits: 3, period: 'BYYMM', separator: '-' },
        sequence,
        periodKey
    });
}

function summarizeItems(items = []) {
    let totalQuantity = 0;
    let totalAmount = 0;
    const normalized = items.map((item, idx) => {
        const qty = Math.max(1, Number.parseInt(item.quantity, 10) || 1);
        const price = roundMoney(item.unit_price || 0);
        const lineTotal = roundMoney(qty * price);
        totalQuantity += qty;
        totalAmount = roundMoney(totalAmount + lineTotal);
        return {
            sort_order: idx,
            garment_type: item.garment_type || 'เสื้อนักเรียน',
            garment_size: item.garment_size || null,
            garment_brand: item.garment_brand || null,
            embroidery_name: item.embroidery_name != null ? String(item.embroidery_name).trim() : '',
            student_code: item.student_code || null,
            level_marks: item.level_marks || null,
            school_crest: item.school_crest || null,
            thread_color: item.thread_color || 'น้ำเงินเข้ม',
            font_style: item.font_style || 'มาตรฐานกระทรวงฯ',
            notes: item.notes || null,
            quantity: qty,
            unit_price: price,
            line_total: lineTotal
        };
    });
    return { items: normalized, totalQuantity, totalAmount };
}

// GET /api/embroidery/meta - ดึงรายชื่อโรงเรียน, สีไหมที่มีอยู่ และสรุปจำนวนงานแต่ละสถานะ
router.get('/meta', asyncHandler(async (_req, res) => {
    const [schoolsResult, customerSchoolsResult, threadsResult, summaryResult, settingsResult] = await Promise.all([
        pool.query(`
            SELECT DISTINCT TRIM(school_name) AS school_name
            FROM embroidery_orders
            WHERE NULLIF(TRIM(COALESCE(school_name, '')), '') IS NOT NULL
            ORDER BY school_name ASC
            LIMIT 100
        `),
        pool.query(`
            SELECT DISTINCT TRIM(name) AS school_name
            FROM customers
            WHERE COALESCE(active, TRUE) = TRUE
              AND (name ILIKE '%โรงเรียน%' OR name ILIKE '%รร.%' OR name ILIKE '%วิทยาลัย%' OR name ILIKE '%ศูนย์พัฒนาเด็ก%')
            ORDER BY school_name ASC
            LIMIT 50
        `),
        pool.query(`
            SELECT DISTINCT thread_color
            FROM embroidery_items
            WHERE NULLIF(TRIM(COALESCE(thread_color, '')), '') IS NOT NULL
            ORDER BY thread_color ASC
            LIMIT 50
        `),
        pool.query(`
            SELECT
              COUNT(*) FILTER (WHERE status = 'RECEIVED')::int AS received,
              COUNT(*) FILTER (WHERE status = 'QUEUED')::int AS queued,
              COUNT(*) FILTER (WHERE status = 'EMBROIDERING')::int AS embroidering,
              COUNT(*) FILTER (WHERE status = 'DONE')::int AS done,
              COUNT(*) FILTER (WHERE status = 'DELIVERED')::int AS delivered,
              COUNT(*) FILTER (WHERE status IN ('RECEIVED', 'QUEUED', 'EMBROIDERING', 'DONE'))::int AS active_total,
              COALESCE(SUM(total_quantity) FILTER (WHERE status IN ('RECEIVED', 'QUEUED', 'EMBROIDERING')), 0)::int AS pending_garments
            FROM embroidery_orders
        `),
        pool.query(`SELECT feature_flags FROM settings WHERE id = 1 LIMIT 1`).catch(() => ({ rows: [] }))
    ]);

    const mergedSchools = Array.from(new Set([
        ...schoolsResult.rows.map((r) => r.school_name),
        ...customerSchoolsResult.rows.map((r) => r.school_name)
    ])).sort((a, b) => a.localeCompare(b, 'th'));

    const flags = settingsResult.rows[0]?.feature_flags || {};
    const rates = {
        ...DEFAULT_EMBROIDERY_RATES,
        ...(flags.embroidery_rates && typeof flags.embroidery_rates === 'object' ? flags.embroidery_rates : {})
    };

    res.json({
        schools: mergedSchools,
        thread_colors: threadsResult.rows.map((r) => r.thread_color),
        rates,
        summary: summaryResult.rows[0] || {
            received: 0, queued: 0, embroidering: 0, done: 0, delivered: 0, active_total: 0, pending_garments: 0
        }
    });
}));

// PUT /api/embroidery/rates - อัปเดตเรทราคาปักต่อจุดในระบบ
router.put('/rates', authorize('document.create'), asyncHandler(async (req, res) => {
    const b = req.body?.rates || req.body || {};
    const cleaned = {
        name_price: roundMoney(Math.max(0, Number(b.name_price ?? DEFAULT_EMBROIDERY_RATES.name_price))),
        abbr_price: roundMoney(Math.max(0, Number(b.abbr_price ?? DEFAULT_EMBROIDERY_RATES.abbr_price))),
        code_price: roundMoney(Math.max(0, Number(b.code_price ?? DEFAULT_EMBROIDERY_RATES.code_price))),
        star_price: roundMoney(Math.max(0, Number(b.star_price ?? DEFAULT_EMBROIDERY_RATES.star_price))),
        stripe_price: roundMoney(Math.max(0, Number(b.stripe_price ?? DEFAULT_EMBROIDERY_RATES.stripe_price))),
        crest_price: roundMoney(Math.max(0, Number(b.crest_price ?? DEFAULT_EMBROIDERY_RATES.crest_price))),
        remove_price: roundMoney(Math.max(0, Number(b.remove_price ?? DEFAULT_EMBROIDERY_RATES.remove_price)))
    };

    await pool.query(
        `UPDATE settings
         SET feature_flags = COALESCE(feature_flags, '{}'::jsonb) || jsonb_build_object('embroidery_rates', $1::jsonb),
             updated_at = NOW()
         WHERE id = 1`,
        [JSON.stringify(cleaned)]
    );
    clearCache('settings');

    res.json({ data: cleaned, message: 'อัปเดตเรทราคาปักเรียบร้อยแล้ว' });
}));

// GET /api/embroidery - รายการออร์เดอร์งานปัก (รองรับจัดกลุ่มหน้าจักรตามโรงเรียน/สีไหม)
router.get('/', asyncHandler(async (req, res) => {
    const {
        search = '',
        status = 'all',
        school = '',
        thread_color = '',
        page = 1,
        limit = 50
    } = req.query;
    const offset = (Number(page) - 1) * Number(limit);
    const params = [];
    let where = 'WHERE 1=1';

    if (status && status !== 'all') {
        if (status === 'ACTIVE') {
            where += ` AND o.status IN ('RECEIVED', 'QUEUED', 'EMBROIDERING', 'DONE')`;
        } else {
            params.push(status);
            where += ` AND o.status = $${params.length}`;
        }
    }

    if (school && school.trim()) {
        params.push(school.trim());
        where += ` AND o.school_name = $${params.length}`;
    }

    if (thread_color && thread_color.trim()) {
        params.push(thread_color.trim());
        where += ` AND EXISTS (
            SELECT 1 FROM embroidery_items ei
            WHERE ei.order_id = o.id AND ei.thread_color = $${params.length}
        )`;
    }

    if (search && search.trim()) {
        params.push(`%${search.trim()}%`);
        const idx = params.length;
        where += ` AND (
            o.order_number ILIKE $${idx} OR
            COALESCE(o.school_name, '') ILIKE $${idx} OR
            COALESCE(o.storage_location, '') ILIKE $${idx} OR
            c.name ILIKE $${idx} OR
            COALESCE(c.phone, '') ILIKE $${idx} OR
            EXISTS (
                SELECT 1 FROM embroidery_items ei
                WHERE ei.order_id = o.id AND (
                    ei.embroidery_name ILIKE $${idx} OR
                    COALESCE(ei.student_code, '') ILIKE $${idx} OR
                    COALESCE(ei.school_crest, '') ILIKE $${idx}
                )
            )
        )`;
    }

    const countQuery = `
        SELECT COUNT(*)::int AS total
        FROM embroidery_orders o
        JOIN customers c ON c.id = o.customer_id
        ${where}
    `;
    const countResult = await pool.query(countQuery, params);
    const total = countResult.rows[0]?.total || 0;

    const dataQuery = `
        SELECT o.*,
               c.name AS customer_name,
               c.phone AS customer_phone,
               c.customer_type,
               COALESCE((
                   SELECT json_agg(ei ORDER BY ei.sort_order ASC, ei.id ASC)
                   FROM embroidery_items ei
                   WHERE ei.order_id = o.id
               ), '[]'::json) AS items
        FROM embroidery_orders o
        JOIN customers c ON c.id = o.customer_id
        ${where}
        ORDER BY
          CASE o.status
            WHEN 'EMBROIDERING' THEN 1
            WHEN 'QUEUED' THEN 2
            WHEN 'RECEIVED' THEN 3
            WHEN 'DONE' THEN 4
            ELSE 5
          END,
          o.id DESC
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}
    `;
    const dataResult = await pool.query(dataQuery, [...params, Number(limit), offset]);

    res.json({
        data: dataResult.rows,
        pagination: { page: Number(page), limit: Number(limit), total }
    });
}));

// GET /api/embroidery/:id - รายละเอียดออร์เดอร์ปักเสื้อ (ใช้ในหน้าแก้ไขและหน้าพิมพ์ Tag/ใบรับผ้า)
router.get('/:id', asyncHandler(async (req, res) => {
    const { id } = req.params;
    const orderQuery = `
        SELECT o.*,
               c.name AS customer_name,
               c.phone AS customer_phone,
               c.email AS customer_email,
               c.address AS customer_address,
               c.customer_type,
               u.name AS creator_name
        FROM embroidery_orders o
        JOIN customers c ON c.id = o.customer_id
        JOIN users u ON u.id = o.created_by
        WHERE o.id = $1
    `;
    const orderResult = await pool.query(orderQuery, [id]);
    const order = orderResult.rows[0];
    if (!order) throw new AppError(404, 'ไม่พบข้อมูลออร์เดอร์งานปักเสื้อ', 'NOT_FOUND');

    const itemsResult = await pool.query(
        `SELECT * FROM embroidery_items WHERE order_id = $1 ORDER BY sort_order ASC, id ASC`,
        [id]
    );
    order.items = itemsResult.rows;

    res.json({ data: order });
}));

// POST /api/embroidery - สร้างออร์เดอร์ปักเสื้อใหม่
router.post('/', authorize('document.create'), validate(embroideryOrderCreateSchema), asyncHandler(async (req, res) => {
    const b = req.body;
    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        const customerResult = await client.query('SELECT * FROM customers WHERE id = $1', [b.customer_id]);
        const customer = customerResult.rows[0];
        if (!customer) throw new AppError(404, 'ไม่พบข้อมูลลูกค้าที่เลือก', 'CUSTOMER_NOT_FOUND');

        const customerSnapshot = {
            id: customer.id,
            name: customer.name,
            phone: customer.phone,
            address: customer.address,
            email: customer.email,
            customer_type: customer.customer_type
        };

        const orderNumber = await nextEmbroideryNumber(client, b.order_date);
        const { items, totalQuantity, totalAmount } = summarizeItems(b.items);

        const orderResult = await client.query(
            `INSERT INTO embroidery_orders (
                order_number, order_date, due_date, customer_id, customer_snapshot,
                school_name, storage_location, status, total_quantity, total_amount,
                deposit_amount, payment_method, remarks, created_by
            ) VALUES (
                $1, $2, $3, $4, $5,
                $6, $7, $8, $9, $10,
                $11, $12, $13, $14
            ) RETURNING *`,
            [
                orderNumber, b.order_date, b.due_date || null, customer.id, JSON.stringify(customerSnapshot),
                b.school_name || null, b.storage_location || null, b.status || 'RECEIVED',
                totalQuantity, totalAmount, roundMoney(b.deposit_amount || 0),
                b.payment_method || 'CASH', b.remarks || null, req.user.id
            ]
        );
        const order = orderResult.rows[0];

        const insertedItems = [];
        for (const item of items) {
            const itemRes = await client.query(
                `INSERT INTO embroidery_items (
                    order_id, sort_order, garment_type, garment_size, garment_brand,
                    embroidery_name, student_code, level_marks, school_crest,
                    thread_color, font_style, notes, quantity, unit_price, line_total
                ) VALUES (
                    $1, $2, $3, $4, $5,
                    $6, $7, $8, $9,
                    $10, $11, $12, $13, $14, $15
                ) RETURNING *`,
                [
                    order.id, item.sort_order, item.garment_type, item.garment_size, item.garment_brand,
                    item.embroidery_name, item.student_code, item.level_marks, item.school_crest,
                    item.thread_color, item.font_style, item.notes, item.quantity, item.unit_price, item.line_total
                ]
            );
            insertedItems.push(itemRes.rows[0]);
        }

        await client.query('COMMIT');
        order.items = insertedItems;
        res.status(201).json({ data: order });
    } catch (err) {
        await client.query('ROLLBACK');
        throw err;
    } finally {
        client.release();
    }
}));

// PUT /api/embroidery/:id - แก้ไข / อัปเดตสถานะ / อัปเดตตำแหน่งจัดเก็บ
router.put('/:id', authorize('document.create'), validate(embroideryOrderUpdateSchema), asyncHandler(async (req, res) => {
    const { id } = req.params;
    const b = req.body;
    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        const existingRes = await client.query('SELECT * FROM embroidery_orders WHERE id = $1 FOR UPDATE', [id]);
        const existing = existingRes.rows[0];
        if (!existing) throw new AppError(404, 'ไม่พบข้อมูลออร์เดอร์งานปักเสื้อ', 'NOT_FOUND');

        let customerSnapshot = existing.customer_snapshot;
        if (b.customer_id && Number(b.customer_id) !== Number(existing.customer_id)) {
            const custRes = await client.query('SELECT * FROM customers WHERE id = $1', [b.customer_id]);
            const c = custRes.rows[0];
            if (!c) throw new AppError(404, 'ไม่พบข้อมูลลูกค้า', 'CUSTOMER_NOT_FOUND');
            customerSnapshot = {
                id: c.id, name: c.name, phone: c.phone, address: c.address, email: c.email, customer_type: c.customer_type
            };
        }

        let totalQuantity = existing.total_quantity;
        let totalAmount = existing.total_amount;
        let nextItems = null;

        if (Array.isArray(b.items)) {
            const summary = summarizeItems(b.items);
            totalQuantity = summary.totalQuantity;
            totalAmount = summary.totalAmount;
            nextItems = summary.items;
        }

        const updatedRes = await client.query(
            `UPDATE embroidery_orders SET
                order_date = $1,
                due_date = $2,
                customer_id = $3,
                customer_snapshot = $4,
                school_name = $5,
                storage_location = $6,
                status = $7,
                total_quantity = $8,
                total_amount = $9,
                deposit_amount = $10,
                payment_method = $11,
                remarks = $12,
                updated_at = NOW()
             WHERE id = $13
             RETURNING *`,
            [
                b.order_date || existing.order_date,
                b.due_date !== undefined ? b.due_date : existing.due_date,
                b.customer_id || existing.customer_id,
                JSON.stringify(customerSnapshot),
                b.school_name !== undefined ? b.school_name : existing.school_name,
                b.storage_location !== undefined ? b.storage_location : existing.storage_location,
                b.status || existing.status,
                totalQuantity,
                totalAmount,
                b.deposit_amount !== undefined ? roundMoney(b.deposit_amount) : existing.deposit_amount,
                b.payment_method || existing.payment_method,
                b.remarks !== undefined ? b.remarks : existing.remarks,
                id
            ]
        );
        const order = updatedRes.rows[0];

        if (nextItems) {
            await client.query('DELETE FROM embroidery_items WHERE order_id = $1', [id]);
            const inserted = [];
            for (const item of nextItems) {
                const itemRes = await client.query(
                    `INSERT INTO embroidery_items (
                        order_id, sort_order, garment_type, garment_size, garment_brand,
                        embroidery_name, student_code, level_marks, school_crest,
                        thread_color, font_style, notes, quantity, unit_price, line_total
                    ) VALUES (
                        $1, $2, $3, $4, $5,
                        $6, $7, $8, $9,
                        $10, $11, $12, $13, $14, $15
                    ) RETURNING *`,
                    [
                        id, item.sort_order, item.garment_type, item.garment_size, item.garment_brand,
                        item.embroidery_name, item.student_code, item.level_marks, item.school_crest,
                        item.thread_color, item.font_style, item.notes, item.quantity, item.unit_price, item.line_total
                    ]
                );
                inserted.push(itemRes.rows[0]);
            }
            order.items = inserted;
        } else {
            const itemsRes = await client.query(
                `SELECT * FROM embroidery_items WHERE order_id = $1 ORDER BY sort_order ASC, id ASC`,
                [id]
            );
            order.items = itemsRes.rows;
        }

        await client.query('COMMIT');
        res.json({ data: order });
    } catch (err) {
        await client.query('ROLLBACK');
        throw err;
    } finally {
        client.release();
    }
}));

// DELETE /api/embroidery/:id - ลบออร์เดอร์ปักเสื้อ (admin เท่านั้น)
router.delete('/:id', authorize('admin'), asyncHandler(async (req, res) => {
    const { id } = req.params;
    const result = await pool.query('DELETE FROM embroidery_orders WHERE id = $1 RETURNING id', [id]);
    if (!result.rows[0]) throw new AppError(404, 'ไม่พบข้อมูลออร์เดอร์งานปักเสื้อ', 'NOT_FOUND');
    res.json({ success: true, message: 'ลบออร์เดอร์งานปักเสื้อเรียบร้อย' });
}));

module.exports = router;
