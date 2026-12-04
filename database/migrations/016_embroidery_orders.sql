-- Migration 016: School Uniform Embroidery Orders & Garment Tagging
BEGIN;

CREATE TABLE IF NOT EXISTS embroidery_orders (
    id BIGSERIAL PRIMARY KEY,
    order_number VARCHAR(80) NOT NULL UNIQUE,
    order_date DATE NOT NULL DEFAULT CURRENT_DATE,
    due_date DATE,
    customer_id BIGINT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    customer_snapshot JSONB NOT NULL,
    school_name VARCHAR(200),
    storage_location VARCHAR(120),
    status VARCHAR(30) NOT NULL DEFAULT 'RECEIVED'
        CHECK (status IN ('RECEIVED', 'QUEUED', 'EMBROIDERING', 'DONE', 'DELIVERED', 'CANCELLED')),
    total_quantity INTEGER NOT NULL DEFAULT 0,
    total_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    deposit_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    payment_method VARCHAR(30) NOT NULL DEFAULT 'CASH',
    remarks TEXT,
    converted_document_id BIGINT REFERENCES documents(id) ON DELETE SET NULL,
    created_by BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS embroidery_items (
    id BIGSERIAL PRIMARY KEY,
    order_id BIGINT NOT NULL REFERENCES embroidery_orders(id) ON DELETE CASCADE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    garment_type VARCHAR(100) NOT NULL DEFAULT 'เสื้อนักเรียน',
    garment_size VARCHAR(60),
    garment_brand VARCHAR(80),
    embroidery_name VARCHAR(200) NOT NULL,
    student_code VARCHAR(80),
    level_marks VARCHAR(80),
    school_crest VARCHAR(150),
    thread_color VARCHAR(80) NOT NULL DEFAULT 'น้ำเงินเข้ม',
    font_style VARCHAR(80) NOT NULL DEFAULT 'มาตรฐานกระทรวงฯ',
    notes TEXT,
    quantity INTEGER NOT NULL DEFAULT 1,
    unit_price NUMERIC(14,2) NOT NULL DEFAULT 0,
    line_total NUMERIC(14,2) NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS embroidery_orders_customer_id_idx ON embroidery_orders(customer_id);
CREATE INDEX IF NOT EXISTS embroidery_orders_status_idx ON embroidery_orders(status);
CREATE INDEX IF NOT EXISTS embroidery_orders_school_idx ON embroidery_orders(school_name);
CREATE INDEX IF NOT EXISTS embroidery_items_order_id_idx ON embroidery_items(order_id);
CREATE INDEX IF NOT EXISTS embroidery_items_name_idx ON embroidery_items(embroidery_name);
CREATE INDEX IF NOT EXISTS embroidery_items_thread_idx ON embroidery_items(thread_color);

ALTER TABLE document_counters
  DROP CONSTRAINT IF EXISTS document_counters_document_type_check;
ALTER TABLE document_counters
  ADD CONSTRAINT document_counters_document_type_check
  CHECK (document_type IN ('QT', 'IN', 'BN', 'RC', 'DO', 'RP', 'EM'));

COMMIT;
