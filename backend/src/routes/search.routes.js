const express = require('express');
const pool = require('../config/db');
const authenticate = require('../middleware/auth');
const asyncHandler = require('../utils/async-handler');
const { calculateWarrantyStatus } = require('../utils/warranty');

const router = express.Router();
router.use(authenticate);

// GET /api/search?q=... - Global Quick Search (Ctrl+K)
router.get('/', asyncHandler(async (req, res) => {
    const raw = String(req.query.q || '').trim();
    if (!raw) {
        return res.json({
            query: '',
            documents: [],
            repairs: [],
            embroidery: [],
            customers: [],
            serials: []
        });
    }

    const like = `%${raw}%`;

    const [docsResult, repairsResult, embroideryResult, customersResult, serialsResult] = await Promise.all([
        pool.query(
            `SELECT d.id, d.document_number, d.document_type, d.document_date, d.grand_total, d.status,
                    c.name AS customer_name, c.phone AS customer_phone
             FROM documents d
             JOIN customers c ON c.id = d.customer_id
             WHERE d.deleted_at IS NULL
               AND (
                   d.document_number ILIKE $1
                   OR c.name ILIKE $1
                   OR COALESCE(c.phone, '') ILIKE $1
                   OR EXISTS (
                       SELECT 1 FROM document_items di
                       WHERE di.document_id = d.id
                         AND (
                             COALESCE(di.serial_number, '') ILIKE $1
                             OR COALESCE(di.description, '') ILIKE $1
                         )
                   )
               )
             ORDER BY d.document_date DESC, d.id DESC
             LIMIT 6`,
            [like]
        ),
        pool.query(
            `SELECT r.id, r.ticket_number, r.ticket_date, r.device_type, r.brand_model,
                    r.serial_number, r.status, r.symptoms,
                    c.name AS customer_name, c.phone AS customer_phone
             FROM repair_tickets r
             JOIN customers c ON c.id = r.customer_id
             WHERE r.ticket_number ILIKE $1
                OR COALESCE(r.brand_model, '') ILIKE $1
                OR COALESCE(r.serial_number, '') ILIKE $1
                OR COALESCE(r.symptoms, '') ILIKE $1
                OR c.name ILIKE $1
                OR COALESCE(c.phone, '') ILIKE $1
             ORDER BY r.id DESC
             LIMIT 6`,
            [like]
        ).catch(() => ({ rows: [] })),
        pool.query(
            `SELECT o.id, o.order_number, o.order_date, o.school_name, o.storage_location,
                    o.status, o.total_quantity, o.total_amount,
                    c.name AS customer_name, c.phone AS customer_phone,
                    (SELECT string_agg(ei.embroidery_name, ', ' ORDER BY ei.sort_order)
                     FROM embroidery_items ei WHERE ei.order_id = o.id) AS embroidery_names
             FROM embroidery_orders o
             JOIN customers c ON c.id = o.customer_id
             WHERE o.order_number ILIKE $1
                OR COALESCE(o.school_name, '') ILIKE $1
                OR COALESCE(o.storage_location, '') ILIKE $1
                OR c.name ILIKE $1
                OR COALESCE(c.phone, '') ILIKE $1
                OR EXISTS (
                    SELECT 1 FROM embroidery_items ei
                    WHERE ei.order_id = o.id AND (
                        ei.embroidery_name ILIKE $1
                        OR COALESCE(ei.student_code, '') ILIKE $1
                    )
                )
             ORDER BY o.id DESC
             LIMIT 6`,
            [like]
        ).catch(() => ({ rows: [] })),
        pool.query(
            `SELECT id, code, name, customer_type, phone, tax_id
             FROM customers
             WHERE COALESCE(active, TRUE) = TRUE
               AND (
                   name ILIKE $1
                   OR COALESCE(code, '') ILIKE $1
                   OR COALESCE(phone, '') ILIKE $1
                   OR COALESCE(tax_id, '') ILIKE $1
               )
             ORDER BY name ASC
             LIMIT 6`,
            [like]
        ),
        pool.query(
            `SELECT di.id AS item_id, di.serial_number, di.warranty_period, di.description,
                    d.id AS document_id, d.document_number, d.document_type, d.document_date,
                    c.name AS customer_name, c.phone AS customer_phone
             FROM document_items di
             JOIN documents d ON d.id = di.document_id
             JOIN customers c ON c.id = d.customer_id
             WHERE d.deleted_at IS NULL
               AND d.status <> 'CANCELLED'
               AND NULLIF(TRIM(COALESCE(di.serial_number, '')), '') IS NOT NULL
               AND (
                   di.serial_number ILIKE $1
                   OR di.description ILIKE $1
                   OR c.name ILIKE $1
                   OR COALESCE(c.phone, '') ILIKE $1
               )
             ORDER BY d.document_date DESC, di.id DESC
             LIMIT 6`,
            [like]
        )
    ]);

    const serials = serialsResult.rows.map((row) => ({
        ...row,
        warranty: calculateWarrantyStatus(row.document_date, row.warranty_period)
    }));

    return res.json({
        query: raw,
        documents: docsResult.rows,
        repairs: repairsResult.rows,
        embroidery: embroideryResult.rows,
        customers: customersResult.rows,
        serials
    });
}));

// GET /api/search/warranty?q=... - ระบบเช็คประกันจาก S/N + ประวัติเครื่อง
router.get('/warranty', asyncHandler(async (req, res) => {
    const raw = String(req.query.q || '').trim();
    const limit = Math.min(Math.max(Number(req.query.limit) || 40, 1), 100);

    let itemsRows = [];
    let repairsRows = [];

    if (!raw) {
        // แสดงรายการที่มี S/N หรือการรับประกันล่าสุด เพื่อให้เห็นข้อมูลได้ทันที
        const [recentItems, recentRepairs] = await Promise.all([
            pool.query(
                `SELECT di.id AS item_id, di.description, di.quantity, di.unit, di.unit_price, di.line_total,
                        di.serial_number, di.warranty_period,
                        d.id AS document_id, d.document_number, d.document_type, d.document_date, d.status AS document_status,
                        c.id AS customer_id, c.name AS customer_name, c.phone AS customer_phone, c.customer_type
                 FROM document_items di
                 JOIN documents d ON d.id = di.document_id
                 JOIN customers c ON c.id = d.customer_id
                 WHERE d.deleted_at IS NULL
                   AND d.status <> 'CANCELLED'
                   AND (
                       NULLIF(TRIM(COALESCE(di.serial_number, '')), '') IS NOT NULL
                       OR NULLIF(TRIM(COALESCE(di.warranty_period, '')), '') IS NOT NULL
                   )
                 ORDER BY d.document_date DESC, d.id DESC, di.id DESC
                 LIMIT $1`,
                [limit]
            ),
            pool.query(
                `SELECT r.id, r.ticket_number, r.ticket_date, r.device_type, r.brand_model,
                        r.serial_number, r.symptoms, r.status, r.is_subcontract, r.estimated_cost,
                        r.technician_notes, r.appointment_date,
                        c.id AS customer_id, c.name AS customer_name, c.phone AS customer_phone
                 FROM repair_tickets r
                 JOIN customers c ON c.id = r.customer_id
                 WHERE NULLIF(TRIM(COALESCE(r.serial_number, '')), '') IS NOT NULL
                 ORDER BY r.ticket_date DESC, r.id DESC
                 LIMIT 20`
            ).catch(() => ({ rows: [] }))
        ]);
        itemsRows = recentItems.rows;
        repairsRows = recentRepairs.rows;
    } else {
        const like = `%${raw}%`;
        const [matchedItems, matchedRepairs] = await Promise.all([
            pool.query(
                `SELECT di.id AS item_id, di.description, di.quantity, di.unit, di.unit_price, di.line_total,
                        di.serial_number, di.warranty_period,
                        d.id AS document_id, d.document_number, d.document_type, d.document_date, d.status AS document_status,
                        c.id AS customer_id, c.name AS customer_name, c.phone AS customer_phone, c.customer_type
                 FROM document_items di
                 JOIN documents d ON d.id = di.document_id
                 JOIN customers c ON c.id = d.customer_id
                 WHERE d.deleted_at IS NULL
                   AND d.status <> 'CANCELLED'
                   AND (
                       COALESCE(di.serial_number, '') ILIKE $1
                       OR COALESCE(di.description, '') ILIKE $1
                       OR d.document_number ILIKE $1
                       OR c.name ILIKE $1
                       OR COALESCE(c.phone, '') ILIKE $1
                   )
                   AND (
                       NULLIF(TRIM(COALESCE(di.serial_number, '')), '') IS NOT NULL
                       OR NULLIF(TRIM(COALESCE(di.warranty_period, '')), '') IS NOT NULL
                       OR COALESCE(di.serial_number, '') ILIKE $1
                   )
                 ORDER BY
                   CASE WHEN LOWER(COALESCE(di.serial_number, '')) = LOWER($2) THEN 0 ELSE 1 END,
                   d.document_date DESC, d.id DESC
                 LIMIT $3`,
                [like, raw, limit]
            ),
            pool.query(
                `SELECT r.id, r.ticket_number, r.ticket_date, r.device_type, r.brand_model,
                        r.serial_number, r.symptoms, r.status, r.is_subcontract, r.estimated_cost,
                        r.technician_notes, r.appointment_date,
                        c.id AS customer_id, c.name AS customer_name, c.phone AS customer_phone
                 FROM repair_tickets r
                 JOIN customers c ON c.id = r.customer_id
                 WHERE COALESCE(r.serial_number, '') ILIKE $1
                    OR r.ticket_number ILIKE $1
                    OR COALESCE(r.brand_model, '') ILIKE $1
                    OR COALESCE(r.symptoms, '') ILIKE $1
                    OR c.name ILIKE $1
                    OR COALESCE(c.phone, '') ILIKE $1
                 ORDER BY
                   CASE WHEN LOWER(COALESCE(r.serial_number, '')) = LOWER($2) THEN 0 ELSE 1 END,
                   r.ticket_date DESC, r.id DESC
                 LIMIT $3`,
                [like, raw, limit]
            ).catch(() => ({ rows: [] }))
        ]);
        itemsRows = matchedItems.rows;
        repairsRows = matchedRepairs.rows;
    }

    const items = itemsRows.map((row) => ({
        ...row,
        warranty: calculateWarrantyStatus(row.document_date, row.warranty_period)
    }));

    const summary = items.reduce((acc, item) => {
        acc.total_items += 1;
        const st = item.warranty?.status;
        if (st === 'ACTIVE' || st === 'LIFETIME') acc.active_warranty += 1;
        else if (st === 'EXPIRING_SOON') acc.expiring_soon += 1;
        else if (st === 'EXPIRED') acc.expired += 1;
        return acc;
    }, {
        total_items: 0,
        active_warranty: 0,
        expiring_soon: 0,
        expired: 0,
        total_repairs: repairsRows.length
    });

    return res.json({
        query: raw,
        summary,
        items,
        repairs: repairsRows
    });
}));

module.exports = router;
