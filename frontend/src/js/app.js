import { request, getToken, clearToken, API_BASE_URL } from './api.js';
import { initTheme } from './theme.js';
import {
  DOC_LABELS, STATUS_LABELS, CUSTOMER_TYPE_LABELS, ITEM_TYPE_LABELS, documentStatusLabel,
  ROLE_LABELS, money, dateThai, today, currentMonth, escapeHtml,
  initials, debounce, setImageSource
} from './utils.js';

initTheme();

if (!getToken()) location.replace('./index.html');

const state = {
  user: null,
  settings: null,
  customers: [],
  documentCustomers: [],
  documentCustomersLoaded: false,
  documentCustomerRequestSequence: 0,
  documentModalOpenSequence: 0,
  products: [],
  productSuggestions: [],
  currentView: 'dashboard',
  dashboardAnalytics: null,
  reportChartData: null,
  editingDocumentId: null,
  editingOriginalCustomerId: null,
  editingMetadataOnly: false,
  documentWizardStep: 1,
  documentsTrashMode: false,
  customerStatus: 'active',
  productStatus: 'active',
  permissions: [],
  advancedReportData: null,
  auditRows: [],
  documentModalInitialState: null,
  sourceRequestSequence: 0
};
const chartInstances = new Map();
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const RECEIPT_PAYMENT_TYPE_LABELS = {
  DEPOSIT: 'มัดจำ',
  PARTIAL: 'ชำระบางส่วน',
  INSTALLMENT: 'ชำระตามงวด',
  FULL: 'ชำระครบทั้งหมด'
};
const RECEIPT_PAYMENT_METHOD_LABELS = {
  CASH: 'เงินสด',
  TRANSFER: 'โอนเข้าบัญชี',
  CHECK: 'เช็ค',
  OTHER: 'อื่น ๆ'
};

function hasPermission(permission) {
  if (!permission) return true;
  if (state.user?.role === 'admin') return true;
  return (state.permissions || state.user?.permissions || []).includes(permission);
}

function setElementPermissionState() {
  $$('[data-permission]').forEach((el) => {
    const allowed = hasPermission(el.dataset.permission);
    el.classList.toggle('hidden', !allowed);
    if ('disabled' in el) el.disabled = !allowed;
  });
}

function getPasswordRequirements(password) {
  const value = String(password || '');
  return {
    length: value.length >= 8,
    uppercase: /[A-Z]/.test(value),
    lowercase: /[a-z]/.test(value),
    number: /[0-9]/.test(value),
    special: /[^A-Za-z0-9]/.test(value),
    allowed: /^[\x21-\x7E]*$/.test(value)
  };
}

function validatePassword(password) {
  const value = String(password || '');
  if (!value) return 'กรุณากรอกรหัสผ่าน';
  if (value.length < 8) return 'รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร';
  if (value.length > 72) return 'รหัสผ่านต้องไม่เกิน 72 ตัวอักษร';
  if (!/^[\x21-\x7E]+$/.test(value)) return 'รหัสผ่านต้องใช้เฉพาะภาษาอังกฤษ ตัวเลข และอักขระพิเศษ โดยห้ามมีช่องว่าง';
  if (!/[A-Z]/.test(value)) return 'รหัสผ่านต้องมีตัวอักษรภาษาอังกฤษพิมพ์ใหญ่อย่างน้อย 1 ตัว';
  if (!/[a-z]/.test(value)) return 'รหัสผ่านต้องมีตัวอักษรภาษาอังกฤษพิมพ์เล็กอย่างน้อย 1 ตัว';
  if (!/[0-9]/.test(value)) return 'รหัสผ่านต้องมีตัวเลขอย่างน้อย 1 ตัว';
  if (!/[^A-Za-z0-9]/.test(value)) return 'รหัสผ่านต้องมีอักขระพิเศษอย่างน้อย 1 ตัว';
  return '';
}

function renderPasswordRequirements(password, markInvalid = false) {
  const rules = getPasswordRequirements(password);
  Object.entries(rules).forEach(([rule, valid]) => {
    const item = document.querySelector(`[data-rule="${rule}"]`);
    if (!item) return;
    item.classList.toggle('is-valid', valid);
    item.classList.toggle('is-invalid', markInvalid && !valid);
  });
  return rules;
}

function refreshIcons() {
  if (window.lucide) window.lucide.createIcons();
}

function cssValue(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function chartTheme() {
  return {
    text: cssValue('--text-soft') || '#64748b',
    muted: cssValue('--muted') || '#94a3b8',
    border: cssValue('--border') || '#cbd5e1',
    surface: cssValue('--surface') || '#ffffff'
  };
}


function chartPalette() {
  return {
    blue: '#4f8dd6',
    blueSoft: 'rgba(79,141,214,.18)',
    purple: '#8b68c8',
    purpleSoft: 'rgba(139,104,200,.18)',
    green: '#36a269',
    greenSoft: 'rgba(54,162,105,.18)',
    amber: '#d5a13b',
    amberSoft: 'rgba(213,161,59,.18)',
    orange: '#d8842f',
    orangeSoft: 'rgba(216,132,47,.18)',
    red: '#d65353',
    redSoft: 'rgba(214,83,83,.18)',
    teal: '#3b9fa3',
    tealSoft: 'rgba(59,159,163,.18)'
  };
}

function destroyChart(id) {
  const chart = chartInstances.get(id);
  if (chart) chart.destroy();
  chartInstances.delete(id);
}

function setChartEmpty(id, empty) {
  const canvas = document.getElementById(id);
  const emptyState = document.querySelector(`[data-chart-empty="${id}"]`);
  if (canvas) canvas.classList.toggle('hidden', empty);
  if (emptyState) emptyState.classList.toggle('hidden', !empty);
}

function createChart(id, configuration, hasData = true) {
  destroyChart(id);
  if (!window.Chart) {
    const emptyState = document.querySelector(`[data-chart-empty="${id}"]`);
    if (emptyState) emptyState.textContent = 'โหลดระบบกราฟไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ตแล้วรีเฟรชหน้า';
    setChartEmpty(id, true);
    return null;
  }
  setChartEmpty(id, !hasData);
  if (!hasData) return null;
  const canvas = document.getElementById(id);
  if (!canvas) return null;
  const chart = new window.Chart(canvas, configuration);
  chartInstances.set(id, chart);
  return chart;
}

function monthLabel(value) {
  const [year, month] = String(value || '').split('-').map(Number);
  if (!year || !month) return value || '-';
  const date = new Date(Date.UTC(year, month - 1, 1));
  return new Intl.DateTimeFormat('th-TH', { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(date);
}

function baseChartOptions({ horizontal = false, showLegend = true, moneyAxis = true } = {}) {
  const theme = chartTheme();
  return {
    responsive: true,
    maintainAspectRatio: false,
    indexAxis: horizontal ? 'y' : 'x',
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: {
        display: showLegend,
        labels: { color: theme.text, usePointStyle: true, boxWidth: 9, padding: 16 }
      },
      tooltip: {
        callbacks: moneyAxis ? {
          label(context) {
            const label = context.dataset.label ? `${context.dataset.label}: ` : '';
            return `${label}${money(context.parsed[horizontal ? 'x' : 'y'] ?? context.raw)}`;
          }
        } : undefined
      }
    },
    scales: {
      x: {
        grid: { color: horizontal ? 'transparent' : theme.border },
        ticks: {
          color: theme.muted,
          callback: horizontal && moneyAxis ? (value) => new Intl.NumberFormat('th-TH', { notation: 'compact' }).format(value) : undefined
        }
      },
      y: {
        beginAtZero: true,
        grid: { color: horizontal ? theme.border : theme.border },
        ticks: {
          color: theme.muted,
          callback: !horizontal && moneyAxis ? (value) => new Intl.NumberFormat('th-TH', { notation: 'compact' }).format(value) : undefined
        }
      }
    }
  };
}

function renderDashboardCharts(analytics = state.dashboardAnalytics) {
  if (!analytics) return;
  state.dashboardAnalytics = analytics;
  const trend = analytics.revenue_trend || [];
  const trendHasData = trend.some((row) => Number(row.received_total) > 0 || Number(row.product_total) > 0 || Number(row.service_total) > 0);
  createChart('revenue-trend-chart', {
    type: 'line',
    data: {
      labels: trend.map((row) => monthLabel(row.month)),
      datasets: [
        { label: 'สินค้า/อะไหล่', data: trend.map((row) => Number(row.product_total)), borderColor: '#4f8dd6', backgroundColor: 'rgba(79,141,214,.14)', tension: .28, fill: false },
        { label: 'ค่าแรง/บริการ', data: trend.map((row) => Number(row.service_total)), borderColor: '#8b68c8', backgroundColor: 'rgba(139,104,200,.14)', tension: .28, fill: false },
        { label: 'ยอดรับสุทธิ', data: trend.map((row) => Number(row.received_total)), borderColor: '#36a269', backgroundColor: 'rgba(54,162,105,.12)', tension: .28, borderWidth: 3, fill: true }
      ]
    },
    options: baseChartOptions()
  }, trendHasData);

  const mix = analytics.revenue_mix || {};
  const mixValues = [Number(mix.product_total || 0), Number(mix.service_total || 0), Number(mix.other_total || 0)];
  createChart('revenue-mix-chart', {
    type: 'doughnut',
    data: {
      labels: ['สินค้า/อะไหล่', 'ค่าแรง/บริการ', 'อื่น ๆ'],
      datasets: [{ data: mixValues, backgroundColor: ['#4f8dd6','#8b68c8','#d8842f'], borderWidth: 2, borderColor: chartTheme().surface }]
    },
    options: {
      responsive: true, maintainAspectRatio: false, cutout: '64%',
      plugins: {
        legend: { position: 'bottom', labels: { color: chartTheme().text, usePointStyle: true, padding: 15 } },
        tooltip: { callbacks: { label: (context) => `${context.label}: ${money(context.raw)}` } }
      }
    }
  }, mixValues.some((value) => value > 0));

  const aging = analytics.receivables_aging || [];
  const agingMap = Object.fromEntries(aging.map((row) => [row.bucket, Number(row.total || 0)]));
  const agingValues = [agingMap.not_due || 0, agingMap.days_1_30 || 0, agingMap.days_31_60 || 0, agingMap.days_61_plus || 0];
  createChart('receivables-aging-chart', {
    type: 'bar',
    data: {
      labels: ['ยังไม่ครบกำหนด', 'เกิน 1–30 วัน', 'เกิน 31–60 วัน', 'เกิน 61 วัน'],
      datasets: [{ label: 'ยอดลูกหนี้', data: agingValues, backgroundColor: ['#4f8dd6','#e0a12f','#d8842f','#d65353'], borderRadius: 8 }]
    },
    options: baseChartOptions({ showLegend: false })
  }, agingValues.some((value) => value > 0));

  const topCustomers = analytics.top_customers || [];
  createChart('top-customers-chart', {
    type: 'bar',
    data: {
      labels: topCustomers.map((row) => row.name),
      datasets: [{ label: 'ยอดรับสุทธิ', data: topCustomers.map((row) => Number(row.total)), backgroundColor: '#36a269', borderRadius: 8 }]
    },
    options: baseChartOptions({ horizontal: true, showLegend: false })
  }, topCustomers.some((row) => Number(row.total) > 0));

  const topServices = analytics.top_services || [];
  createChart('top-services-chart', {
    type: 'bar',
    data: {
      labels: topServices.map((row) => row.description),
      datasets: [{ label: 'รายได้จากบริการ', data: topServices.map((row) => Number(row.total)), backgroundColor: '#8b68c8', borderRadius: 8 }]
    },
    options: baseChartOptions({ horizontal: true, showLegend: false })
  }, topServices.some((row) => Number(row.total) > 0));

  const insights = analytics.insights || {};
  $('#insight-receipt-count').textContent = `${Number(insights.receipt_count || 0).toLocaleString('th-TH')} ฉบับ`;
  $('#insight-average-receipt').textContent = money(insights.average_receipt || 0);
  $('#insight-conversion-rate').textContent = `${Number(insights.quotation_conversion_rate || 0).toLocaleString('th-TH', { maximumFractionDigits: 1 })}%`;
  $('#insight-top-customer').textContent = insights.top_customer || '-';
}

function renderReportCharts(data = state.reportChartData) {
  if (!data) return;
  if (data.sales_by_type || data.revenue || data.aging) { renderAdvancedReport(data); return; }
  state.reportChartData = data;
  const summary = data.summary || {};
  const mixValues = [Number(summary.product_total || 0), Number(summary.service_total || 0), Math.max(0, Number(summary.gross_total || 0) - Number(summary.product_total || 0) - Number(summary.service_total || 0))];
  createChart('report-mix-chart', {
    type: 'doughnut',
    data: { labels: ['สินค้า/อะไหล่','ค่าแรง/บริการ','อื่น ๆ'], datasets: [{ data: mixValues, backgroundColor: ['#4f8dd6','#8b68c8','#d8842f'], borderWidth: 2, borderColor: chartTheme().surface }] },
    options: { responsive: true, maintainAspectRatio: false, cutout: '60%', plugins: { legend: { position: 'bottom', labels: { color: chartTheme().text, usePointStyle: true } }, tooltip: { callbacks: { label: (context) => `${context.label}: ${money(context.raw)}` } } } }
  }, mixValues.some((value) => value > 0));

  const counts = Object.fromEntries((data.by_type || []).map((row) => [row.document_type, Number(row.count || 0)]));
  const docValues = ['QT','IN','BN','RC','DO'].map((type) => counts[type] || 0);
  createChart('report-document-chart', {
    type: 'bar',
    data: { labels: ['ใบเสนอราคา','ใบแจ้งหนี้','ใบวางบิล','ใบเสร็จ','ใบส่งของ / ใบส่งมอบงาน'], datasets: [{ label: 'จำนวนเอกสาร', data: docValues, backgroundColor: ['#4f8dd6','#d5a13b','#8b68c8','#36a269','#3b9fa3'], borderRadius: 7 }] },
    options: baseChartOptions({ showLegend: false, moneyAxis: false })
  }, docValues.some((value) => value > 0));
}
function dateTimeThai(value) {
  if (!value) return '-';
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return '-';
  return new Intl.DateTimeFormat('th-TH-u-ca-buddhist', {
    day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit'
  }).format(parsed);
}

function showToast(message, type = 'success') {
  const toast = $('#toast');
  if (!toast) return;
  const icon = type === 'error' ? 'circle-alert' : type === 'warning' ? 'triangle-alert' : 'circle-check';
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `<i data-lucide="${icon}"></i><span>${escapeHtml(message)}</span>`;
  toast.classList.add('show');
  refreshIcons();
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove('show'), 3600);
}
function showGlobalError(error) {
  const box = $('#global-alert');
  box.textContent = error.message || String(error);
  box.className = 'alert alert-danger';
  box.classList.remove('hidden');
  showToast(error.message || String(error), 'error');
  setTimeout(() => box.classList.add('hidden'), 7000);
}
function tableLoading(colspan, message = 'กำลังโหลดข้อมูล...', rows = 4) {
  const cols = Math.max(1, Number(colspan) || 5);
  const widths = ['lg', 'md', 'sm', 'md', 'sm'];
  const skeletonRows = Array.from({ length: rows }, (_, rIdx) => {
    const cells = Array.from({ length: cols }, (_, cIdx) => {
      const size = widths[(rIdx + cIdx) % widths.length];
      return `<td><span class="skeleton-line ${size}"></span></td>`;
    }).join('');
    return `<tr class="skeleton-row" aria-label="${escapeHtml(message)}">${cells}</tr>`;
  }).join('');
  return skeletonRows;
}
function cardSkeletonLoading(count = 3) {
  return `<div class="skeleton-card-stack">${Array.from({ length: count }, () => `
    <div class="skeleton-card-item">
      <span class="skeleton-line lg"></span>
      <span class="skeleton-line sm"></span>
    </div>`).join('')}</div>`;
}
function tableEmpty(colspan, icon, title, detail = '', actionHtml = '') {
  return `<tr><td colspan="${colspan}" class="table-empty"><div class="table-empty-card"><i data-lucide="${icon}"></i><strong>${escapeHtml(title)}</strong>${detail ? `<span>${escapeHtml(detail)}</span>` : ''}${actionHtml}</div></td></tr>`;
}
function setBusy(button, busy, busyText = 'กำลังบันทึก...') {
  if (!button) return;
  if (busy) {
    if (button.dataset.busy === 'true') return;
    button.dataset.busy = 'true';
    button.dataset.originalText = button.innerHTML;
    button.disabled = true;
    button.textContent = busyText;
  } else {
    button.dataset.busy = 'false';
    button.disabled = false;
    button.innerHTML = button.dataset.originalText || button.innerHTML;
    refreshIcons();
  }
}

function isBusy(button) {
  return button?.dataset.busy === 'true';
}

async function runWithBusy(button, task, busyText = 'กำลังโหลด...') {
  if (isBusy(button)) return;
  setBusy(button, true, busyText);
  try {
    await task();
  } finally {
    setBusy(button, false);
  }
}

const viewMeta = {
  dashboard: ['แดชบอร์ดควบคุม', 'ภาพรวมรายได้ เอกสาร และงานค้าง', 'layout-dashboard'],
  documents: ['คลังเอกสาร', 'จัดการใบเสนอราคา ใบแจ้งหนี้ ใบวางบิล ใบเสร็จ และใบส่งของ / ใบส่งมอบงาน', 'file-plus-2'],
  repairs: ['งานรับซ่อม', 'บันทึกใบรับเครื่องซ่อม ติดตามสถานะ และหนังสือสัญญาความยินยอมส่งซ่อมต่อศูนย์เฉพาะทาง', 'wrench'],
  embroidery: ['งานปักเสื้อนักเรียน', 'รับออร์เดอร์ปักชื่อ-ตราโรงเรียน จัดคิวจักร พิมพ์สติกเกอร์ Tag และแจ้งเตือนลูกค้า', 'scissors'],
  warranty: ['เช็คประกัน & S/N', 'ค้นหาวันหมดประกันและประวัติการซ่อมจากหมายเลข Serial Number (S/N)', 'shield-check'],
  customers: ['รายชื่อลูกค้า', 'ข้อมูลลูกค้าและกฎการหัก ณ ที่จ่าย', 'users'],
  products: ['สินค้าและบริการ', 'คลังรายการมาตรฐาน ค่าแรง อะไหล่ และค่าใช้จ่าย', 'package'],
  reports: ['รายงานการเงิน', 'รายงานรายได้ ลูกหนี้ ภาษี ยอดขาย และเอกสารยกเลิก', 'chart-no-axes-combined'],
  audit: ['Audit Log', 'ตรวจสอบประวัติการกระทำของผู้ใช้และระบบ', 'history'],
  settings: ['ตั้งค่าระบบ', 'ข้อมูลร้าน การรับชำระเงิน รูปแบบเอกสาร และผู้ใช้งาน', 'settings']
};

async function switchView(name) {
  const requiredPermission = { dashboard:'dashboard.view', documents:'document.view', repairs:'document.view', embroidery:'document.view', warranty:'document.view', customers:'customer.view', products:'product.view', reports:'report.view', audit:'audit.view', settings:'settings.view' }[name];
  if (requiredPermission && !hasPermission(requiredPermission)) {
    showToast('คุณไม่มีสิทธิ์เปิดหน้านี้', 'warning');
    return;
  }
  state.currentView = name;
  localStorage.setItem('tong_billing_current_view', name);
  $$('.view').forEach((el) => el.classList.toggle('active', el.id === `view-${name}`));
  $$('.nav-item').forEach((el) => el.classList.toggle('active', el.dataset.view === name));
  $('#page-title').textContent = viewMeta[name][0];
  $('#page-subtitle').textContent = viewMeta[name][1];
  const iconWrap = $('#page-heading-icon');
  if (iconWrap && viewMeta[name]?.[2]) {
    iconWrap.innerHTML = `<i data-lucide="${viewMeta[name][2]}"></i>`;
    refreshIcons();
  }
  $('#sidebar').classList.remove('open');
  $('#user-menu').classList.add('hidden');

  try {
    if (name === 'dashboard') await loadDashboard();
    if (name === 'dashboard') checkAttachExpiryForDashboard();
    if (name === 'documents') await loadDocuments();
    if (name === 'repairs') await loadRepairs();
    if (name === 'embroidery') await loadEmbroideryOrders();
    if (name === 'warranty') await loadWarrantyLookup();
    if (name === 'customers') await loadCustomers();
    if (name === 'products') await loadProducts();
    if (name === 'reports') await loadReport();
    if (name === 'audit') await loadAuditLogs();
    if (name === 'settings') await Promise.all([loadSettings(), loadUsers(), loadAttachmentMeta()]);
  } catch (error) { showGlobalError(error); }
}

function applyRole() {
  state.permissions = state.user.permissions || [];
  const isAdmin = state.user.role === 'admin';
  const canWrite = hasPermission('document.create') || hasPermission('customer.create') || hasPermission('product.create');
  $$('.admin-only').forEach((el) => el.classList.toggle('hidden', !isAdmin));
  $$('.writer-only').forEach((el) => el.classList.toggle('hidden', !canWrite));
  setElementPermissionState();
  $('#current-user-name').textContent = state.user.name;
  $('#current-user-role').textContent = ROLE_LABELS[state.user.role];
  $('#user-avatar').textContent = initials(state.user.name);
}

async function loadInitialData() {
  const [me, settings, customers, products, productSuggestions] = await Promise.all([
    request('/auth/me'),
    request('/settings'),
    // Use `all` here deliberately.  Some older deployed backends still treat
    // a NULL `active` value as inactive when status=active is requested.
    // We apply the single source of truth (`isActiveRecord`) below instead.
    request('/customers?limit=200&page=1&status=all', { cache: 'no-store' }),
    request('/products?limit=200&page=1', { cache: 'no-store' }),
    // Keep the page usable during a rolling deployment where the frontend
    // may become live a few seconds before the new backend route.
    request('/products/suggestions', { cache: 'no-store' }).catch(() => ({ data: [] }))
  ]);
  state.user = me.user;
  state.settings = settings.data;
  state.customers = customers.data;
  // The document modal owns its customer list. Do not let a slower initial
  // request overwrite a newer modal refresh when the user clicks Create early.
  if (!state.documentCustomersLoaded && state.documentCustomerRequestSequence === 0) {
    state.documentCustomers = normaliseDocumentCustomers(customers.data);
    state.documentCustomersLoaded = true;
  }
  state.products = products.data;
  state.productSuggestions = Array.isArray(productSuggestions.data) ? productSuggestions.data : products.data;
  applyRole();
  applyBrand();
  updateSignatureOptionAvailability();
  renderCustomerOptions();
  ensureProductDatalist();
  const savedView = localStorage.getItem('tong_billing_current_view');
  const allowedViews = Object.keys(viewMeta);
  loadEmbroideryMeta();
  await switchView(allowedViews.includes(savedView) ? savedView : 'dashboard');
}

function applyBrand() {
  $('#sidebar-shop-name').textContent = state.settings?.shop_name_en || state.settings?.shop_name_th || 'Tong Service IT';
  setImageSource($('#sidebar-logo'), state.settings?.logo_url);
}

function updateSignatureOptionAvailability() {
  const checkbox = $('#doc-show-signature');
  const help = $('#doc-signature-help');
  if (!checkbox || !help) return;

  const available = Boolean(state.settings?.saved_signature_url);
  checkbox.disabled = !available;

  if (!available) {
    checkbox.checked = false;
    help.textContent = 'ยังไม่มีลายเซ็นในระบบ กรุณาอัปโหลดในหน้าตั้งค่าก่อน';
    return;
  }

  help.textContent = checkbox.checked
    ? 'เอกสารนี้จะแสดง Snapshot ลายเซ็นที่บันทึกไว้'
    : 'เลือกเป็นรายเอกสาร หรือเว้นไว้สำหรับเซ็นด้วยมือ';
}

function imageControls(type) {
  const isLogo = type === 'logo';
  return {
    label: isLogo ? 'โลโก้' : 'ลายเซ็น',
    fileInput: $(isLogo ? '#setting-logo-file' : '#setting-signature-file'),
    sourceInput: $(isLogo ? '#setting-logo-url' : '#setting-signature-url'),
    preview: $(isLogo ? '#setting-logo-preview' : '#setting-signature-preview'),
    status: $(isLogo ? '#setting-logo-status' : '#setting-signature-status'),
    fieldName: isLogo ? 'logo' : 'signature',
    endpoint: isLogo ? '/settings/logo' : '/settings/signature'
  };
}

function setStoredImageState(type, source) {
  const controls = imageControls(type);
  controls.sourceInput.value = source || '';
  controls.fileInput.value = '';
  setImageSource(controls.preview, source || '');
  controls.status.className = 'image-url-status';
  controls.status.textContent = source
    ? `มี${controls.label}ในระบบแล้ว`
    : `ยังไม่ได้อัปโหลด${controls.label}`;
  if (source) controls.status.classList.add('is-success');
}

function handleImageFileChange(type, event) {
  const controls = imageControls(type);
  const file = event.currentTarget.files?.[0];
  controls.status.className = 'image-url-status';
  if (!file) {
    setImageSource(controls.preview, controls.sourceInput.value);
    controls.status.textContent = controls.sourceInput.value
      ? `มี${controls.label}ในระบบแล้ว`
      : 'ยังไม่ได้เลือกไฟล์';
    return;
  }
  const allowed = ['image/png', 'image/jpeg', 'image/webp'];
  if (!allowed.includes(file.type)) {
    event.currentTarget.value = '';
    controls.status.textContent = 'รองรับเฉพาะไฟล์ PNG, JPG/JPEG และ WebP';
    controls.status.classList.add('is-error');
    return;
  }
  if (file.size > 500 * 1024) {
    event.currentTarget.value = '';
    controls.status.textContent = `ไฟล์${controls.label}ต้องมีขนาดไม่เกิน 500 KB`;
    controls.status.classList.add('is-error');
    return;
  }
  const previewUrl = URL.createObjectURL(file);
  controls.preview.onload = () => URL.revokeObjectURL(previewUrl);
  controls.preview.src = previewUrl;
  controls.status.textContent = `พร้อมอัปโหลด: ${file.name} (${Math.ceil(file.size / 1024)} KB)`;
  controls.status.classList.add('is-success');
}

function removeStoredImage(type) {
  const controls = imageControls(type);
  controls.fileInput.value = '';
  controls.sourceInput.value = '';
  setImageSource(controls.preview, '');
  controls.status.className = 'image-url-status';
  controls.status.textContent = `${controls.label}จะถูกลบเมื่อกดบันทึกการตั้งค่า`;
}

async function uploadSelectedImage(type) {
  const controls = imageControls(type);
  const file = controls.fileInput.files?.[0];
  if (!file) return controls.sourceInput.value;
  const formData = new FormData();
  formData.append(controls.fieldName, file);
  const result = await request(controls.endpoint, { method: 'POST', body: formData });
  state.settings = result.data;
  const source = type === 'logo' ? result.data.logo_url : result.data.saved_signature_url;
  setStoredImageState(type, source || '');
  controls.status.textContent = `อัปโหลด${controls.label}สำเร็จ`;
  return source || '';
}

async function loadDashboard() {
  const months = Number($('#dashboard-period')?.value || 6);
  $('#recent-documents').innerHTML = tableLoading(5, 'กำลังโหลดเอกสารล่าสุด...', 5);
  const overdue = $('#overdue-list');
  overdue.className = '';
  overdue.innerHTML = cardSkeletonLoading(3);
  refreshIcons();
  const result = await request(`/dashboard?months=${months}`);
  $('#stat-income').textContent = money(result.stats.monthly_income);
  $('#stat-outstanding').textContent = money(result.stats.outstanding);
  $('#stat-withholding').textContent = money(result.stats.yearly_withholding);
  $('#stat-fee').textContent = money(result.stats.yearly_transfer_fee);

  const rs = result.repairs_summary || { pending: 0, in_progress: 0, sent_out: 0, done: 0, active_total: 0 };
  if ($('#dash-repair-pending')) $('#dash-repair-pending').textContent = rs.pending ?? 0;
  if ($('#dash-repair-progress')) $('#dash-repair-progress').textContent = rs.in_progress ?? 0;
  if ($('#dash-repair-sentout')) $('#dash-repair-sentout').textContent = rs.sent_out ?? 0;
  if ($('#dash-repair-done')) $('#dash-repair-done').textContent = rs.done ?? 0;
  updateSidebarRepairBadge(rs.active_total ?? 0);

  if (!result.overdue.length) {
    overdue.className = 'empty-state';
    overdue.innerHTML = '<i data-lucide="badge-check"></i><strong>ไม่มีงานค้าง</strong><span>เอกสารทั้งหมดอยู่ในสถานะปกติ</span>';
  } else {
    overdue.className = '';
    overdue.innerHTML = result.overdue.map((doc) => `
      <div class="overdue-item"><div><strong>${escapeHtml(doc.document_number)}</strong><div>${escapeHtml(doc.customer_name)}</div></div><div><small>ครบกำหนด ${dateThai(doc.due_date)}</small><strong>${money(doc.grand_total)}</strong></div></div>
    `).join('');
  }

  const recent = $('#recent-documents');
  recent.innerHTML = result.recent.length ? result.recent.map((doc) => `
    <tr><td><strong>${escapeHtml(doc.document_number)}</strong></td><td>${escapeHtml(doc.customer_name)}</td><td><span class="type-badge">${DOC_LABELS[doc.document_type]}</span></td><td>${money(doc.grand_total)}</td><td><span class="status-badge status-${doc.status}">${documentStatusLabel(doc.status, doc.document_type)}</span></td></tr>
  `).join('') : '<tr><td colspan="5" class="table-empty">ยังไม่มีเอกสาร</td></tr>';
  renderDashboardCharts(result.analytics);
  refreshIcons();
}

function isActiveRecord(record) {
  const value = record?.active;
  // Older customer rows may not have an active value. Treat those rows as
  // active until a user explicitly deactivates them.
  if (value == null) return true;
  if (value === true || value === 1) return true;
  if (typeof value === 'string') return ['true', 't', '1', 'yes'].includes(value.trim().toLowerCase());
  return false;
}

function normaliseDocumentCustomers(rows) {
  if (!Array.isArray(rows)) throw new Error('รูปแบบข้อมูลรายชื่อลูกค้าไม่ถูกต้อง');
  return rows
    .filter((customer) => customer && customer.id && String(customer.name || '').trim())
    // This list comes from status=all. Older database rows/views may omit
    // the active value, so a missing value must not hide a valid customer.
    .filter(isActiveRecord)
    .map((customer) => ({ ...customer, active: true }));
}

function setDocumentCustomerLoadStatus(message = '', { error = false, retry = false } = {}) {
  const status = $('#doc-customer-load-status');
  const retryButton = $('#doc-retry-customers');
  if (status) {
    status.textContent = message;
    status.classList.toggle('is-error', error);
  }
  if (retryButton) retryButton.classList.toggle('hidden', !retry);
}

function renderCustomerOptions() {
  const select = $('#doc-customer');
  if (!select) return;
  const selectedId = select.value;

  if (!state.documentCustomersLoaded) {
    select.innerHTML = '<option value="">กำลังโหลดรายชื่อลูกค้า...</option>';
    return;
  }

  const activeCustomers = state.documentCustomers.filter(isActiveRecord);
  select.innerHTML = activeCustomers.length
    ? '<option value="">เลือกลูกค้า</option>'
      + activeCustomers.map((customer) => `<option value="${customer.id}">${escapeHtml(customer.name)} · ${CUSTOMER_TYPE_LABELS[customer.customer_type] || customer.customer_type || '-'}</option>`).join('')
    : '<option value="" disabled>ไม่พบลูกค้าที่เปิดใช้งาน</option>';

  if (selectedId && activeCustomers.some((customer) => String(customer.id) === String(selectedId))) {
    select.value = String(selectedId);
  }
}

async function refreshDocumentCustomers(selectedId = $('#doc-customer')?.value || '') {
  const select = $('#doc-customer');
  const requestSequence = ++state.documentCustomerRequestSequence;
  const cachedActiveCustomers = state.documentCustomers.filter(isActiveRecord);
  select.innerHTML = '<option value="">กำลังโหลดรายชื่อลูกค้า...</option>';
  select.disabled = true;
  setDocumentCustomerLoadStatus('กำลังโหลดรายชื่อลูกค้า...');
  try {
    // Document forms use their own unpaginated endpoint. This avoids coupling
    // the dropdown to the customer-list page/filter and handles legacy
    // active=NULL rows in the backend query itself.
    const result = await request(`/customers/document-options?_=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' }
    });
    if (requestSequence !== state.documentCustomerRequestSequence) return false;
    state.documentCustomers = normaliseDocumentCustomers(result.data);
    state.documentCustomersLoaded = true;
  } catch (error) {
    if (requestSequence !== state.documentCustomerRequestSequence) return false;
    if (cachedActiveCustomers.length) {
      state.documentCustomers = cachedActiveCustomers;
      state.documentCustomersLoaded = true;
      setDocumentCustomerLoadStatus('โหลดรายชื่อใหม่ไม่สำเร็จ กำลังแสดงรายชื่อครั้งล่าสุด', { error: true, retry: true });
    } else {
      state.documentCustomers = [];
      state.documentCustomersLoaded = false;
      select.innerHTML = '<option value="" disabled>โหลดรายชื่อลูกค้าไม่สำเร็จ</option>';
      setDocumentCustomerLoadStatus('โหลดรายชื่อลูกค้าไม่สำเร็จ กรุณากดลองใหม่', { error: true, retry: true });
    }
    return false;
  } finally {
    if (requestSequence === state.documentCustomerRequestSequence) select.disabled = false;
  }
  if (requestSequence !== state.documentCustomerRequestSequence) return false;
  renderCustomerOptions();
  setDocumentCustomerLoadStatus('');
  if (selectedId && state.documentCustomers.some((customer) => isActiveRecord(customer) && String(customer.id) === String(selectedId))) {
    $('#doc-customer').value = String(selectedId);
  }
  updateAllowedDocumentTypes();
  return true;
}

async function loadCustomers(search = '') {
  const status = $('#customer-status-filter')?.value || state.customerStatus || 'active';
  state.customerStatus = status;
  $('#customers-table').innerHTML = tableLoading(7, 'กำลังโหลดรายชื่อลูกค้า...');
  const result = await request(`/customers?limit=200&page=1&status=${status}&search=${encodeURIComponent(search)}`, { cache: 'no-store' });
  state.customers = result.data;
  $('#customer-count').textContent = `${result.pagination.total} รายการ`;
  $('#customers-table').innerHTML = result.data.length ? result.data.map((c) => {
    const active = isActiveRecord(c);
    const actions = active
      ? `${state.user.role !== 'viewer' ? actionIcon({icon:'pencil',title:'แก้ไขลูกค้า',data:{'customer-edit':c.id},className:'action-edit'}) : ''}${state.user.role === 'admin' ? actionIcon({icon:'user-x',title:'ปิดใช้งานลูกค้า',data:{'customer-deactivate':c.id},className:'action-danger'}) : ''}`
      : `${state.user.role === 'admin' ? actionIcon({icon:'rotate-ccw',title:'กู้คืนลูกค้า',data:{'customer-restore':c.id},className:'action-success'}) : ''}`;
    return `<tr class="${active ? '' : 'deleted-row'}"><td><strong>${escapeHtml(c.name)}</strong><br><small>${escapeHtml(c.code || '')}</small></td><td>${CUSTOMER_TYPE_LABELS[c.customer_type]}</td><td>${escapeHtml(c.tax_id || '-')}</td><td>${escapeHtml(c.phone || '-')}</td><td>${c.withholding_enabled ? `${Number(c.withholding_rate)}% · ${c.withholding_basis === 'service' ? 'เฉพาะบริการ' : 'ยอดรวม'}` : 'ไม่หัก'}</td><td><span class="status-badge ${active ? 'status-PAID' : 'status-CANCELLED'}">${active ? 'ใช้งาน' : 'ปิดใช้งาน'}</span></td><td><div class="table-actions">${actions}</div></td></tr>`;
  }).join('') : tableEmpty(7, 'users-round', search ? 'ไม่พบลูกค้าที่ค้นหา' : 'ยังไม่มีข้อมูลลูกค้า', search ? 'ลองเปลี่ยนคำค้นหาหรือสถานะที่เลือก' : 'เริ่มจากเพิ่มลูกค้ารายแรกเพื่อออกเอกสาร', state.user.role !== 'viewer' ? `<button class="link-button" type="button" onclick="document.getElementById('customer-name').focus()">เพิ่มลูกค้า</button>` : '');
  // Loading/searching the customer-management page must not be required to
  // populate (or accidentally replace) the document modal's customer list.
  bindMasterDataButtons(); refreshIcons();
}

async function loadProducts(search = '') {
  const status = $('#product-status-filter')?.value || state.productStatus || 'active';
  state.productStatus = status;
  $('#products-table').innerHTML = tableLoading(7, 'กำลังโหลดสินค้าและบริการ...');
  const result = await request(`/products?limit=200&page=1&status=${status}&search=${encodeURIComponent(search)}`, { cache: 'no-store' });
  state.products = result.data;
  $('#product-count').textContent = `${result.pagination.total} รายการ`;
  $('#products-table').innerHTML = result.data.length ? result.data.map((p) => {
    const actions = p.active
      ? `${state.user.role !== 'viewer' ? actionIcon({icon:'pencil',title:'แก้ไขสินค้า/บริการ',data:{'product-edit':p.id},className:'action-edit'}) : ''}${state.user.role === 'admin' ? actionIcon({icon:'package-x',title:'ปิดใช้งานสินค้า/บริการ',data:{'product-deactivate':p.id},className:'action-danger'}) : ''}`
      : `${state.user.role === 'admin' ? actionIcon({icon:'rotate-ccw',title:'กู้คืนสินค้า/บริการ',data:{'product-restore':p.id},className:'action-success'}) : ''}`;
    return `<tr class="${p.active ? '' : 'deleted-row'}"><td>${escapeHtml(p.sku || '-')}</td><td><strong>${escapeHtml(p.name)}</strong><br><small>${escapeHtml(p.category || '')}</small></td><td>${ITEM_TYPE_LABELS[p.item_type]}</td><td>${escapeHtml(p.unit)}</td><td>${money(p.price)}</td><td><span class="status-badge ${p.active ? 'status-PAID' : 'status-CANCELLED'}">${p.active ? 'ใช้งาน' : 'ปิดใช้งาน'}</span></td><td><div class="table-actions">${actions}</div></td></tr>`;
  }).join('') : tableEmpty(7, 'package-search', search ? 'ไม่พบสินค้า/บริการที่ค้นหา' : 'ยังไม่มีสินค้า/บริการ', search ? 'ลองเปลี่ยนคำค้นหาหรือสถานะที่เลือก' : 'เพิ่มรายการมาตรฐานไว้ใช้ซ้ำตอนออกเอกสาร', state.user.role !== 'viewer' ? `<button class="link-button" type="button" onclick="document.getElementById('product-name').focus()">เพิ่มสินค้า/บริการ</button>` : '');
  bindMasterDataButtons(); ensureProductDatalist(); refreshIcons();
}

function customerPayload() { return {name:$('#customer-name').value,customer_type:$('#customer-type').value,tax_id:$('#customer-tax-id').value,branch_name:$('#customer-branch').value,address:$('#customer-address').value,phone:$('#customer-phone').value,email:$('#customer-email').value,withholding_enabled:$('#customer-withholding-enabled').checked,withholding_rate:$('#customer-withholding-rate').value,withholding_basis:$('#customer-withholding-basis').value,withholding_threshold:$('#customer-threshold').value,receipt_transfer_fee:$('#customer-transfer-fee').value}; }
function productPayload() { return {sku:$('#product-sku').value,name:$('#product-name').value,item_type:$('#product-type').value,unit:$('#product-unit').value,price:$('#product-price').value,category:$('#product-category').value}; }
function resetCustomerForm(){ $('#customer-form').reset(); $('#customer-edit-id').value=''; $('#customer-code').value=''; $('#customer-code').placeholder='สร้างอัตโนมัติ เช่น 0001'; $('#customer-form-title').textContent='เพิ่มลูกค้า'; $('#customer-cancel-edit').classList.add('hidden'); $('#customer-type').value='general'; $('#customer-withholding-rate').value='3'; resetCustomerDefaults(); }
function resetProductForm(){ $('#product-form').reset(); $('#product-edit-id').value=''; $('#product-form-title').textContent='เพิ่มสินค้า / บริการ'; $('#product-cancel-edit').classList.add('hidden'); $('#product-unit').value='งาน'; $('#product-price').value='0'; }
function bindMasterDataButtons(){
  $$('[data-customer-edit]').forEach(b=>b.addEventListener('click',async()=>{const {data:c}=await request(`/customers/${b.dataset.customerEdit}`); $('#customer-edit-id').value=c.id; $('#customer-form-title').textContent='แก้ไขลูกค้า'; $('#customer-cancel-edit').classList.remove('hidden'); $('#customer-code').value=c.code||''; $('#customer-name').value=c.name||''; $('#customer-type').value=c.customer_type; $('#customer-tax-id').value=c.tax_id||''; $('#customer-branch').value=c.branch_name||''; $('#customer-address').value=c.address||''; $('#customer-phone').value=c.phone||''; $('#customer-email').value=c.email||''; $('#customer-withholding-enabled').checked=!!c.withholding_enabled; $('#customer-withholding-rate').value=c.withholding_rate; $('#customer-withholding-basis').value=c.withholding_basis; $('#customer-threshold').value=c.withholding_threshold; $('#customer-transfer-fee').value=c.receipt_transfer_fee; $('#customer-name').focus();}));
  $$('[data-product-edit]').forEach(b=>b.addEventListener('click',async()=>{const {data:p}=await request(`/products/${b.dataset.productEdit}`); $('#product-edit-id').value=p.id; $('#product-form-title').textContent='แก้ไขสินค้า / บริการ'; $('#product-cancel-edit').classList.remove('hidden'); $('#product-sku').value=p.sku||''; $('#product-name').value=p.name||''; $('#product-type').value=p.item_type; $('#product-unit').value=p.unit; $('#product-price').value=p.price; $('#product-category').value=p.category||''; $('#product-name').focus();}));
  $$('[data-customer-deactivate]').forEach(b=>b.addEventListener('click',async()=>{const reason=await promptReason('กรุณาระบุเหตุผลที่ปิดใช้งานลูกค้า','ไม่มีการใช้งานแล้ว'); if(!reason||!confirm('ยืนยันปิดใช้งานลูกค้ารายนี้? เอกสารเก่าจะไม่เปลี่ยนแปลง'))return; await request(`/customers/${b.dataset.customerDeactivate}/deactivate`,{method:'POST',body:JSON.stringify({reason})}); showToast('ปิดใช้งานลูกค้าแล้ว'); await loadCustomers($('#customer-search').value);}));
  $$('[data-product-deactivate]').forEach(b=>b.addEventListener('click',async()=>{const reason=await promptReason('กรุณาระบุเหตุผลที่ปิดใช้งานรายการ','ยกเลิกใช้งานรายการนี้'); if(!reason||!confirm('ยืนยันปิดใช้งานรายการนี้? เอกสารเก่าจะไม่เปลี่ยนแปลง'))return; await request(`/products/${b.dataset.productDeactivate}/deactivate`,{method:'POST',body:JSON.stringify({reason})}); showToast('ปิดใช้งานสินค้า/บริการแล้ว'); await loadProducts($('#product-search').value);}));
  $$('[data-customer-restore]').forEach(b=>b.addEventListener('click',async()=>{if(!confirm('ยืนยันกู้คืนลูกค้ารายนี้?'))return; await request(`/customers/${b.dataset.customerRestore}/restore`,{method:'POST'}); showToast('กู้คืนลูกค้าแล้ว'); await loadCustomers($('#customer-search').value);}));
  $$('[data-product-restore]').forEach(b=>b.addEventListener('click',async()=>{if(!confirm('ยืนยันกู้คืนรายการนี้?'))return; await request(`/products/${b.dataset.productRestore}/restore`,{method:'POST'}); showToast('กู้คืนสินค้า/บริการแล้ว'); await loadProducts($('#product-search').value);}));
}

function ensureProductDatalist() {
  let list = $('#product-master-list');
  if (!list) {
    list = document.createElement('datalist');
    list.id = 'product-master-list';
    document.body.appendChild(list);
  }
  // Legacy product rows may not have an `active` value.  As with customers,
  // hide only rows that were explicitly deactivated.
  const suggestions = state.productSuggestions.length ? state.productSuggestions : state.products;
  list.innerHTML = suggestions.filter((p) => p.active !== false).map((p) => {
    const source = p.source === 'document_history' ? 'จากเอกสารเดิม' : (p.sku || 'รายการเดิม');
    return `<option value="${escapeHtml(p.name)}">${escapeHtml(source)} · ${escapeHtml(p.unit || 'งาน')} · ${money(p.price)}</option>`;
  }).join('');
}

async function refreshProductSuggestions() {
  const result = await request('/products/suggestions', { cache: 'no-store' });
  state.productSuggestions = Array.isArray(result.data) ? result.data : [];
  ensureProductDatalist();
  return state.productSuggestions;
}

async function loadDocuments({ preserveTable = false } = {}) {
  const search = $('#document-search').value.trim();
  const type = $('#document-type-filter').value;
  const status = $('#document-status-filter').value;
  if (!preserveTable) $('#documents-table').innerHTML = tableLoading(8, 'กำลังโหลดเอกสาร...');
  const params = new URLSearchParams({ limit:'100', page:'1', search });
  if (type) params.set('type', type);
  if (status) params.set('status', status);
  if (state.documentsTrashMode) params.set('deleted_only', 'true');

  const result = await request(`/documents?${params}`);
  const modeNote = $('#documents-mode-note');
  modeNote.classList.toggle('hidden', !state.documentsTrashMode);
  modeNote.innerHTML = state.documentsTrashMode
    ? '<i data-lucide="trash-2"></i><span>กำลังแสดงเอกสารในถังขยะ สามารถกู้คืนได้โดยผู้ดูแลระบบ</span>'
    : '';
  $('#trash-toggle').innerHTML = state.documentsTrashMode
    ? '<i data-lucide="files"></i> กลับคลังเอกสาร'
    : '<i data-lucide="trash-2"></i> ถังขยะ';

  $('#documents-table').innerHTML = result.data.length ? result.data.map((d) => {
    const actions = renderDocumentActions(d);
    return `<tr class="${d.deleted_at ? 'deleted-row' : ''}">
      <td><strong>${escapeHtml(d.document_number)}</strong>${d.deleted_at ? `<br><small>ลบเมื่อ ${dateThai(d.deleted_at)}</small>` : ''}</td>
      <td>${dateThai(d.document_date)}</td>
      <td>${escapeHtml(d.customer_name)}</td>
      <td><span class="type-badge">${DOC_LABELS[d.document_type]}</span></td>
      <td>${money(d.grand_total)}</td>
      <td>${money(d.net_total)}</td>
      <td><span class="status-badge status-${d.status}">${documentStatusLabel(d.status, d.document_type)}</span>${d.deleted_at ? '<br><small class="deleted-label">อยู่ในถังขยะ</small>' : ''}</td>
      <td><div class="table-actions">${actions}</div></td>
    </tr>`;
  }).join('') : (state.documentsTrashMode
    ? tableEmpty(8, 'trash-2', 'ถังขยะว่าง', 'ยังไม่มีเอกสารที่ถูกลบ')
    : tableEmpty(8, 'file-plus-2', search || type || status ? 'ไม่พบเอกสารตามเงื่อนไข' : 'ยังไม่มีเอกสาร', search || type || status ? 'ลองล้างตัวกรองหรือเปลี่ยนคำค้นหา' : 'เริ่มสร้างใบเสนอราคา ใบแจ้งหนี้ หรือใบเสร็จฉบับแรก', '<button class="link-button writer-only" data-open-document>สร้างเอกสารฉบับแรก</button>'));
  bindDynamicDocumentButtons();
  refreshIcons();
}

function documentCapabilities(documentRow) {
  const role = state.user.role;
  const status = documentRow.status;
  const deleted = Boolean(documentRow.deleted_at);
  return {
    canEdit: !deleted && (
      (role === 'admin' && ['DRAFT','PENDING','APPROVED','IN_PROGRESS','OVERDUE','PAID'].includes(status))
      || (role === 'staff' && ['DRAFT','PENDING','APPROVED','IN_PROGRESS','OVERDUE','PAID'].includes(status))
    ),
    canEditMetadata: !deleted && role === 'admin' && ['CANCELLED','REJECTED'].includes(status),
    canCancel: !deleted && ((role === 'admin' && ['DRAFT','PENDING','APPROVED','IN_PROGRESS','REJECTED','OVERDUE','PAID'].includes(status)) || (role === 'staff' && ['DRAFT','PENDING','APPROVED','IN_PROGRESS'].includes(status))),
    canDelete: !deleted && ((role === 'admin' && ['DRAFT','PENDING','APPROVED','IN_PROGRESS','REJECTED','OVERDUE','PAID','CANCELLED'].includes(status)) || (role === 'staff' && ['DRAFT','PENDING'].includes(status))),
    canRestore: deleted && role === 'admin',
    canWorkflow: !deleted && ['admin','staff'].includes(role) && documentRow.document_type === 'QT'
  };
}

function actionIcon({ icon, title, data, className = '' }) {
  const attrs = Object.entries(data).map(([key, value]) => `data-${key}="${escapeHtml(String(value))}"`).join(' ');
  return `<button class="icon-action ${className}" type="button" title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}" ${attrs}><i data-lucide="${icon}"></i></button>`;
}

function workflowStatusOptions(documentRow, caps) {
  if (!documentRow.deleted_at && ['admin','staff'].includes(state.user?.role) && documentRow.document_type === 'RC' && documentRow.status === 'PENDING') {
    return [{ value: 'PAID', label: 'ยืนยันรับชำระ' }];
  }
  if (!caps.canWorkflow) return [];
  if (documentRow.status === 'PENDING') {
    return [
      { value: 'APPROVED', label: 'ลูกค้าอนุมัติ' },
      { value: 'REJECTED', label: 'ลูกค้าไม่อนุมัติ' }
    ];
  }
  if (documentRow.status === 'APPROVED') {
    return [{ value: 'IN_PROGRESS', label: 'เริ่มดำเนินงาน' }];
  }
  return [];
}

function statusActionSelect(documentId, options) {
  if (!options.length) return '';
  const choices = options.map((option) => `<option value="${escapeHtml(option.value)}">${escapeHtml(option.label)}</option>`).join('');
  return `<select class="status-action-select" data-status-select="${escapeHtml(String(documentId))}" aria-label="เปลี่ยนสถานะเอกสาร"><option value="">เปลี่ยนสถานะ</option>${choices}</select>`;
}

function renderDocumentActions(d) {
  const caps = documentCapabilities(d);
  const actions = [];
  if (!d.deleted_at) {
    actions.push(actionIcon({ icon:'eye', title:'ดูเอกสาร', data:{ 'view-id':d.id } }));
    actions.push(actionIcon({ icon:'printer', title:'พิมพ์เอกสาร', data:{ 'print-id':d.id }, className:'action-print' }));
  }
  actions.push(actionIcon({ icon:'history', title:'ดูประวัติการเปลี่ยนแปลง', data:{ 'audit-id':d.id } }));
  if (caps.canEdit) actions.push(actionIcon({ icon:'pencil', title:'แก้ไขเอกสาร', data:{ 'edit-id':d.id }, className:'action-edit' }));
  if (caps.canEditMetadata) actions.push(actionIcon({ icon:'file-pen-line', title:'แก้ไขวันที่เอกสาร วันครบกำหนด หมายเหตุ หรือลายเซ็น', data:{ 'metadata-id':d.id }, className:'action-edit' }));
  const statusOptions = workflowStatusOptions(d, caps);
  if (statusOptions.length) actions.push(statusActionSelect(d.id, statusOptions));
  if (caps.canCancel) actions.push(actionIcon({ icon:'file-x-2', title:'ยกเลิกเอกสาร', data:{ 'cancel-id':d.id }, className:'action-warning' }));
  if (!d.deleted_at && ['admin','staff'].includes(state.user?.role) && !['PAID','CANCELLED','REJECTED'].includes(d.status)) {
    if (d.document_type === 'QT') {
      actions.push(actionIcon({ icon:'package-check', title:'สร้างใบส่งมอบจากเอกสารนี้', data:{ 'next-type':'DO', 'next-source':d.id }, className:'action-success' }));
      if (['private','general'].includes(d.customer_type)) {
        actions.push(actionIcon({ icon:'calendar-clock', title:'สร้างใบแจ้งหนี้จากเอกสารนี้', data:{ 'next-type':'IN', 'next-source':d.id }, className:'action-warning' }));
      }
    }
    if (d.document_type === 'DO' && ['private','general'].includes(d.customer_type)) {
      actions.push(actionIcon({ icon:'calendar-clock', title:'สร้างใบแจ้งหนี้จากเอกสารนี้', data:{ 'next-type':'IN', 'next-source':d.id }, className:'action-warning' }));
    }
    if (
      (d.customer_type === 'private' && d.document_type === 'IN')
      || (d.customer_type === 'government' && ['QT','DO'].includes(d.document_type))
      || (!['private','government'].includes(d.customer_type) && ['QT','DO','IN'].includes(d.document_type))
    ) {
      actions.push(actionIcon({ icon:'badge-dollar-sign', title:'รับชำระและออกใบเสร็จ', data:{ 'next-type':'RC', 'next-source':d.id }, className:'action-success' }));
    }
  }
  if (caps.canDelete) actions.push(actionIcon({ icon:'trash-2', title:'ย้ายไปถังขยะ', data:{ 'delete-id':d.id }, className:'action-danger' }));
  if (caps.canRestore) actions.push(actionIcon({ icon:'rotate-ccw', title:'กู้คืนเอกสาร', data:{ 'restore-id':d.id }, className:'action-success' }));
  return actions.join('');
}

let reasonModalResolve = null;

function closeReasonModal(value = null) {
  const modal = $('#reason-modal');
  modal?.classList.add('hidden');
  const errorBox = $('#reason-modal-error');
  if (errorBox) errorBox.classList.add('hidden');
  document.body.style.overflow = $('#document-modal')?.classList.contains('hidden') === false ? 'hidden' : '';
  if (reasonModalResolve) {
    const resolve = reasonModalResolve;
    reasonModalResolve = null;
    resolve(value);
  }
}

async function promptReason(message, defaultValue, confirmText = 'ยืนยัน') {
  const modal = $('#reason-modal');
  const input = $('#reason-modal-input');
  const title = $('#reason-modal-title');
  const messageBox = $('#reason-modal-message');
  const confirmButton = $('#reason-modal-confirm');
  const errorBox = $('#reason-modal-error');

  if (!modal || !input || !confirmButton) {
    const value = window.prompt(message, defaultValue || '');
    if (value === null) return null;
    const reason = value.trim();
    if (reason.length < 3) {
      showGlobalError(new Error('กรุณาระบุเหตุผลอย่างน้อย 3 ตัวอักษร'));
      return null;
    }
    return reason;
  }

  title.textContent = 'ยืนยันการทำรายการ';
  messageBox.textContent = message;
  input.value = defaultValue || '';
  confirmButton.textContent = confirmText;
  errorBox.classList.add('hidden');
  modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  setTimeout(() => input.focus(), 0);

  return new Promise((resolve) => {
    reasonModalResolve = resolve;
  });
}

function bindReasonModal() {
  $$('[data-close-reason]').forEach((element) => element.addEventListener('click', () => closeReasonModal(null)));
  $('#reason-modal-cancel')?.addEventListener('click', () => closeReasonModal(null));
  $('#reason-modal-confirm')?.addEventListener('click', () => {
    const input = $('#reason-modal-input');
    const errorBox = $('#reason-modal-error');
    const reason = input.value.trim();
    if (reason.length < 3) {
      errorBox.textContent = 'กรุณาระบุเหตุผลอย่างน้อย 3 ตัวอักษร';
      errorBox.classList.remove('hidden');
      input.focus();
      return;
    }
    closeReasonModal(reason);
  });
}


async function openAuditModal(documentId) {
  const modal = $('#audit-modal');
  const list = $('#audit-list');
  modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  list.innerHTML = '<div class="table-empty loading-state"><span class="spinner"></span><strong>กำลังโหลดประวัติ...</strong></div>';
  try {
    const result = await request(`/documents/${documentId}/audit`);
    $('#audit-document-number').textContent = result.document_number;
    const labels = {
      CREATE:'สร้างเอกสาร', UPDATE:'แก้ไขเอกสาร', UPDATE_STATUS:'เปลี่ยนสถานะ',
      CANCEL:'ยกเลิกเอกสาร', SOFT_DELETE:'ย้ายไปถังขยะ', RESTORE:'กู้คืนเอกสาร'
    };
    list.innerHTML = result.data.length ? result.data.map((entry) => `
      <article class="audit-entry">
        <div class="audit-entry-head"><strong>${escapeHtml(labels[entry.action] || entry.action)}</strong><time>${dateTimeThai(entry.created_at)}</time></div>
        <div class="audit-user"><i data-lucide="user-round"></i> ${escapeHtml(entry.user_name || 'ระบบ')}</div>
        <pre>${escapeHtml(JSON.stringify(entry.details || {}, null, 2))}</pre>
      </article>`).join('') : '<div class="table-empty-card audit-empty"><i data-lucide="history"></i><strong>ยังไม่มีประวัติ</strong><span>เอกสารนี้ยังไม่มีรายการเปลี่ยนแปลงเพิ่มเติม</span></div>';
    refreshIcons();
  } catch (error) {
    list.innerHTML = `<div class="alert alert-danger">${escapeHtml(error.message)}</div>`;
  }
}

function closeAuditModal() {
  $('#audit-modal').classList.add('hidden');
  document.body.style.overflow = $('#document-modal').classList.contains('hidden') ? '' : 'hidden';
}

function bindDynamicDocumentButtons() {
  $$('[data-view-id]').forEach((button) => button.addEventListener('click', () => window.open(`./print.html?id=${button.dataset.viewId}`, '_blank', 'noopener')));
  $$('[data-print-id]').forEach((button) => button.addEventListener('click', () => window.open(`./print.html?id=${button.dataset.printId}`, '_blank', 'noopener')));
  $$('[data-edit-id]').forEach((button) => button.addEventListener('click', () => openDocumentModal(Number(button.dataset.editId)).catch(showGlobalError)));
  $$('[data-metadata-id]').forEach((button) => button.addEventListener('click', () => openDocumentModal(Number(button.dataset.metadataId), null, null, true).catch(showGlobalError)));
  $$('[data-next-type]').forEach((button) => button.addEventListener('click', () => openDocumentModal(null, button.dataset.nextType, Number(button.dataset.nextSource)).catch(showGlobalError)));
  $$('[data-audit-id]').forEach((button) => button.addEventListener('click', () => openAuditModal(Number(button.dataset.auditId))));
  $$('[data-status-id]').forEach((button) => button.addEventListener('click', async () => {
    if (!confirm(`ยืนยันเปลี่ยนสถานะเป็น ${STATUS_LABELS[button.dataset.status]}?`)) return;
    try {
      await request(`/documents/${button.dataset.statusId}/status`, { method:'PATCH', body:JSON.stringify({ status:button.dataset.status }) });
      showToast('อัปเดตสถานะแล้ว');
      await loadDocuments();
      loadDashboard().catch(showGlobalError);
    } catch (error) { showGlobalError(error); }
  }));

  $$('[data-status-select]').forEach((select) => select.addEventListener('change', async () => {
    const nextStatus = select.value;
    if (!nextStatus) return;
    const previousValue = select.value;
    select.disabled = true;
    if (!confirm(`ยืนยันเปลี่ยนสถานะเป็น ${STATUS_LABELS[nextStatus]}?`)) {
      select.value = '';
      select.disabled = false;
      return;
    }
    try {
      await request(`/documents/${select.dataset.statusSelect}/status`, { method:'PATCH', body:JSON.stringify({ status:nextStatus }) });
      showToast('อัปเดตสถานะแล้ว');
      await loadDocuments();
      loadDashboard().catch(showGlobalError);
    } catch (error) {
      select.value = previousValue;
      select.disabled = false;
      showGlobalError(error);
    }
  }));
  $$('[data-cancel-id]').forEach((button) => button.addEventListener('click', async () => {
    const reason = await promptReason('กรุณาระบุเหตุผลในการยกเลิกเอกสาร', 'ยกเลิกเนื่องจากข้อมูลไม่ถูกต้อง');
    if (!reason) return;
    try {
      await request(`/documents/${button.dataset.cancelId}/cancel`, { method:'POST', body:JSON.stringify({ reason }) });
      showToast('ยกเลิกเอกสารแล้ว');
      await Promise.all([loadDocuments(), loadDashboard()]);
    } catch (error) { showGlobalError(error); }
  }));
  $$('[data-delete-id]').forEach((button) => button.addEventListener('click', async () => {
    let impact;
    try {
      ({ data: impact } = await request(`/documents/${button.dataset.deleteId}/impact`));
    } catch (error) {
      return showGlobalError(error);
    }
    const documentId = Number(button.dataset.deleteId);
    const activeTargets = (impact.relations || []).filter((relation) =>
      Number(relation.source_id) === documentId
      && !relation.target_deleted_at
      && relation.target_status !== 'CANCELLED'
    );
    if (activeTargets.length) {
      const numbers = activeTargets.map((relation) => relation.target_number).join(', ');
      return showGlobalError(new Error(`ยังลบไม่ได้ เพราะเอกสารนี้ถูกนำไปสร้างเอกสารต่อแล้ว: ${numbers} กรุณายกเลิกหรือลบเอกสารปลายทางก่อน`));
    }
    const activeSources = (impact.relations || []).filter((relation) =>
      Number(relation.target_id) === documentId && !relation.source_deleted_at
    );
    if (activeSources.length) {
      const numbers = activeSources.map((relation) => relation.source_number).join(', ');
      if (!confirm(`เอกสารนี้เชื่อมกับ ${numbers} การลบจะทำให้ระบบคำนวณสถานะเอกสารต้นทางใหม่ ต้องการดำเนินการต่อหรือไม่?`)) return;
    }
    const reason = await promptReason('กรุณาระบุเหตุผลในการลบเอกสาร', 'สร้างเอกสารผิดหรือข้อมูลซ้ำ');
    if (!reason) return;
    try {
      await request(`/documents/${button.dataset.deleteId}`, { method:'DELETE', body:JSON.stringify({ reason }) });
      showToast('ย้ายเอกสารไปถังขยะแล้ว');
      await Promise.all([loadDocuments(), loadDashboard()]);
    } catch (error) { showGlobalError(error); }
  }));
  $$('[data-restore-id]').forEach((button) => button.addEventListener('click', async () => {
    if (!confirm('ยืนยันกู้คืนเอกสารนี้กลับเข้าสู่คลังเอกสาร?')) return;
    try {
      await request(`/documents/${button.dataset.restoreId}/restore`, { method:'POST' });
      showToast('กู้คืนเอกสารแล้ว');
      await loadDocuments();
    } catch (error) { showGlobalError(error); }
  }));
  $$('[data-open-document]', $('#documents-table')).forEach((button) => button.addEventListener('click', () => openDocumentModal().catch(showGlobalError)));
}

function resetCustomerDefaults() {
  const type = $('#customer-type').value;
  const defaults = {
    general: { enabled:false, threshold:0, fee:0, basis:'none' },
    private: { enabled:true, threshold:1000, fee:20, basis:'full' },
    government: { enabled:true, threshold:10000, fee:0, basis:'full' }
  }[type];
  $('#customer-withholding-enabled').checked = defaults.enabled;
  $('#customer-threshold').value = defaults.threshold;
  $('#customer-transfer-fee').value = defaults.fee;
  $('#customer-withholding-basis').value = defaults.basis;
}

$('#customer-form').addEventListener('submit', async (event) => {
  event.preventDefault(); const button=event.submitter; setBusy(button,true);
  try { const id=$('#customer-edit-id').value; await request(id?`/customers/${id}`:'/customers',{method:id?'PUT':'POST',body:JSON.stringify(customerPayload())}); resetCustomerForm(); await loadCustomers($('#customer-search').value); showToast(id?'แก้ไขลูกค้าสำเร็จ':'เพิ่มลูกค้าสำเร็จ'); } catch(error){showGlobalError(error);} finally{setBusy(button,false);}
});
$('#customer-type').addEventListener('change', resetCustomerDefaults);
$('#customer-cancel-edit').addEventListener('click', resetCustomerForm);
$('#customer-search').addEventListener('input', debounce((e)=>loadCustomers(e.target.value).catch(showGlobalError),350));
$('#customer-status-filter').addEventListener('change',()=>loadCustomers($('#customer-search').value).catch(showGlobalError));

$('#product-form').addEventListener('submit', async (event) => {
  event.preventDefault(); const button=event.submitter; setBusy(button,true);
  try { const id=$('#product-edit-id').value; await request(id?`/products/${id}`:'/products',{method:id?'PUT':'POST',body:JSON.stringify(productPayload())}); resetProductForm(); await loadProducts($('#product-search').value); await refreshProductSuggestions(); showToast(id?'แก้ไขสินค้า/บริการสำเร็จ':'เพิ่มสินค้า/บริการสำเร็จ'); } catch(error){showGlobalError(error);} finally{setBusy(button,false);}
});
$('#product-cancel-edit').addEventListener('click', resetProductForm);
$('#product-search').addEventListener('input', debounce((e)=>loadProducts(e.target.value).catch(showGlobalError),350));
$('#product-status-filter').addEventListener('change',()=>loadProducts($('#product-search').value).catch(showGlobalError));

const allowedTypesByCustomer = {
  general: ['QT','IN','RC','DO'],
  private: ['QT','IN','BN','RC','DO'],
  government: ['QT','RC','DO']
};
function selectedCustomer() {
  return state.documentCustomers.find((customer) => String(customer.id) === $('#doc-customer').value)
    || state.customers.find((customer) => String(customer.id) === $('#doc-customer').value);
}

function parseCustomerSnapshot(value) {
  if (!value) return {};
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return {}; }
}

function preserveEditingDocumentCustomer(doc) {
  const customerId = Number(doc?.customer_id);
  state.editingOriginalCustomerId = Number.isInteger(customerId) && customerId > 0 ? customerId : null;
  if (!state.editingOriginalCustomerId) return;

  const exists = state.documentCustomers.some((customer) => Number(customer.id) === customerId);
  if (!exists) {
    const snapshot = parseCustomerSnapshot(doc.customer_snapshot);
    state.documentCustomers.push({
      id: customerId,
      name: doc.customer_name || snapshot.name || `ลูกค้ารหัส ${customerId}`,
      customer_type: snapshot.customer_type || 'general',
      active: true,
      document_snapshot: true
    });
    renderCustomerOptions();
  }
  $('#doc-customer').value = String(customerId);
}

function documentCustomerId() {
  const selectedId = Number($('#doc-customer').value);
  if (Number.isInteger(selectedId) && selectedId > 0) return selectedId;
  if (state.editingDocumentId && state.editingOriginalCustomerId) return state.editingOriginalCustomerId;
  return null;
}

const documentFlowCopy = {
  general: 'ใบเสนอราคา → ใบแจ้งหนี้ → รับชำระ หรือสร้างใบแจ้งหนี้โดยตรง',
  private: 'ใบเสนอราคา → ใบแจ้งหนี้ → ใบวางบิล และรับชำระจากใบแจ้งหนี้',
  government: 'ใบเสนอราคา → ส่งมอบงาน → รับชำระ'
};

const documentDetailCopy = {
  QT: ['จัดทำใบเสนอราคา', 'เพิ่มรายการ ราคา เงื่อนไข และระยะเวลาที่เสนอให้ลูกค้า'],
  DO: ['บันทึกการส่งมอบ', 'เลือกใบเสนอราคาต้นทางเพื่อลดการกรอกข้อมูลซ้ำ'],
  IN: ['จัดทำใบแจ้งหนี้', 'แจ้งยอดก่อนรับชำระ โดยเลือกใบเสนอราคาหรือกรอกรายการเองได้'],
  BN: ['สร้างใบวางบิล', 'เลือกใบแจ้งหนี้หลายใบของลูกค้ารายเดียวกัน'],
  RC: ['รับชำระและออกใบเสร็จ', 'สำหรับลูกค้าเอกชนให้ออกใบเสร็จจากใบแจ้งหนี้ (IN) เท่านั้น เพื่อดึงรายละเอียดสินค้า/บริการครบถ้วน']
};

function setWizardStep(step) {
  const nextStep = Math.min(3, Math.max(1, Number(step) || 1));
  state.documentWizardStep = nextStep;
  $$('[data-wizard-step]').forEach((panel) => panel.classList.toggle('active', Number(panel.dataset.wizardStep) === nextStep));
  $$('[data-wizard-indicator]').forEach((indicator) => {
    const indicatorStep = Number(indicator.dataset.wizardIndicator);
    indicator.classList.toggle('active', indicatorStep === nextStep);
    indicator.classList.toggle('complete', indicatorStep < nextStep);
  });

  const mobileProgress = $('#stepper-progress-fill');
  const mobileCount = $('#stepper-mobile-count');
  const mobileTitle = $('#stepper-mobile-title');
  if (mobileProgress) {
    mobileProgress.style.width = nextStep === 1 ? '33.3%' : nextStep === 2 ? '66.6%' : '100%';
  }
  if (mobileCount) {
    mobileCount.textContent = `ขั้นตอนที่ ${nextStep} จาก 3`;
  }
  if (mobileTitle) {
    const titles = {
      1: 'เลือกงานและเอกสารต้นทาง',
      2: 'รายละเอียดและเงื่อนไข',
      3: 'ตรวจสอบก่อนบันทึก'
    };
    mobileTitle.textContent = titles[nextStep] || '';
  }

  $('#wizard-back').classList.toggle('hidden', nextStep === 1);
  $('#wizard-next').classList.toggle('hidden', nextStep === 3);
  $('#save-document').classList.toggle('hidden', nextStep !== 3);
  $('#document-form-error').classList.add('hidden');
  $('.document-modal-card').scrollTo({ top: 0, behavior: 'smooth' });
  refreshIcons();
}

function selectedSourceInputs() {
  return $$('#source-documents-list input:checked');
}

function selectedSourceTotal() {
  return selectedSourceInputs().reduce((sum, input) => sum + (Number(input.dataset.total) || 0), 0);
}

function sourceDrivenDocument() {
  return !state.editingDocumentId && selectedSourceInputs().length > 0;
}

function updateSourceDrivenItems() {
  const type = $('#doc-type').value;
  const selectedCount = selectedSourceInputs().length;
  const driven = sourceDrivenDocument() || type === 'BN';
  $('#document-items').classList.toggle('hidden', driven);
  $('#add-item').classList.toggle('hidden', driven);
  $('#toggle-advanced-lines').classList.toggle('hidden', driven);
  $('#advanced-line-actions').classList.add('hidden');
  $('#source-items-notice').classList.toggle('hidden', !driven);

  const notice = $('#source-items-notice');
  if (notice) {
    const title = $('strong', notice);
    const detail = $('span', notice);
    if (type === 'BN') {
      title.textContent = selectedCount ? `รวมใบแจ้งหนี้ ${selectedCount} ใบอัตโนมัติ` : 'เลือกใบแจ้งหนี้เพื่อสร้างใบวางบิล';
      detail.textContent = 'ยอดและเลขที่ใบแจ้งหนี้จะถูกสร้างเป็นรายการในใบวางบิลโดยไม่ต้องกรอกซ้ำ';
    } else if (driven) {
      title.textContent = 'รายการจะดึงจากเอกสารต้นทาง';
      detail.textContent = 'ไม่ต้องกรอกซ้ำ ช่วยลดความผิดพลาดของยอดและรายละเอียด';
    }
  }
  updateDocumentPreview();
}

function updateReceiptPaymentVisibility({ applyDefaults = false } = {}) {
  const isReceipt = $('#doc-type').value === 'RC';
  $('#receipt-payment-box').classList.toggle('hidden', !isReceipt);
  if (!isReceipt) return;

  const customer = selectedCustomer();
  if (applyDefaults) {
    $('#doc-receipt-withholding-enabled').checked = Boolean(customer?.withholding_enabled);
    $('#doc-receipt-withholding-rate').value = customer?.withholding_rate ?? 0;
    $('#doc-receipt-withholding-amount').value = '';
    $('#doc-receipt-transfer-fee').value = customer?.receipt_transfer_fee ?? 0;
    $('#doc-payment-received-date').value = $('#doc-date').value || today();
    $('#doc-withholding-certificate-number').value = '';
    $('#doc-withholding-certificate-date').value = '';
    $('#doc-receipt-payment-amount').value = '';
    $('#doc-installment-number').value = '';
    $('#doc-installment-count').value = '';
    setReceiptPaymentType('FULL', { syncAmount: false });
    setReceiptPaymentMethod('TRANSFER', { applyDefaultFee: false });
  }
  updateReceiptWithholdingVisibility();
  updateReceiptPaymentTypeVisibility();
  updateReceiptPaymentMethodVisibility();
}

function selectedReceiptPaymentType() {
  return $('input[name="doc-receipt-payment-type"]:checked')?.value || 'FULL';
}

function setReceiptPaymentType(value, { syncAmount = true } = {}) {
  const input = $(`input[name="doc-receipt-payment-type"][value="${value}"]`)
    || $('#doc-payment-type-full');
  input.checked = true;
  updateReceiptPaymentTypeVisibility({ syncAmount });
}

function selectedReceiptPaymentMethod() {
  return $('input[name="doc-receipt-payment-method"]:checked')?.value || 'TRANSFER';
}

function setReceiptPaymentMethod(value, { applyDefaultFee = false } = {}) {
  const input = $(`input[name="doc-receipt-payment-method"][value="${value}"]`)
    || $('#doc-payment-method-transfer');
  input.checked = true;
  updateReceiptPaymentMethodVisibility({ applyDefaultFee });
}

function updateReceiptPaymentMethodVisibility({ applyDefaultFee = false } = {}) {
  const isTransfer = selectedReceiptPaymentMethod() === 'TRANSFER';
  $('#receipt-transfer-fee-field')?.classList.toggle('hidden', !isTransfer);
  if (!isTransfer) {
    $('#doc-receipt-transfer-fee').value = '0';
  } else if (applyDefaultFee && Number($('#doc-receipt-transfer-fee').value || 0) === 0) {
    $('#doc-receipt-transfer-fee').value = selectedCustomer()?.receipt_transfer_fee ?? 0;
  }
  updateReceiptBalanceFromSelection({ preserveAmount: true });
  updateDocumentPreview();
}

function receiptSourceBalance() {
  const selected = selectedSourceInputs()[0];
  if (!selected) return null;
  const total = Number(selected.dataset.total || 0);
  const paid = Number(selected.dataset.paid || 0);
  const remaining = Number(selected.dataset.remaining || total);
  return { total, paid, remaining };
}

function updateReceiptWithholdingVisibility() {
  const enabled = Boolean($('#doc-receipt-withholding-enabled')?.checked);
  $('#receipt-withholding-fields')?.classList.toggle('hidden', !enabled);
}

function updateReceiptInstallmentWarning() {
  const warning = $('#receipt-installment-warning');
  if (!warning) return false;
  const balance = receiptSourceBalance();
  const installmentNumber = Number($('#doc-installment-number').value || 0);
  const shouldWarn = selectedReceiptPaymentType() === 'INSTALLMENT'
    && installmentNumber > 1
    && balance
    && balance.paid <= 0;
  warning.classList.toggle('hidden', !shouldWarn);
  $('span', warning).textContent = shouldWarn
    ? 'ยังไม่พบการชำระงวดที่ 1 กรุณาบันทึกงวดที่ 1 ก่อน หรือเปลี่ยนเป็น “ชำระบางส่วน”'
    : '';
  return shouldWarn;
}

function updateReceiptPaymentTypeVisibility({ syncAmount = false } = {}) {
  const paymentType = selectedReceiptPaymentType();
  const isInstallment = paymentType === 'INSTALLMENT';
  $('#receipt-installment-fields')?.classList.toggle('hidden', !isInstallment);
  if (!isInstallment) {
    $('#doc-installment-number').value = '';
    $('#doc-installment-count').value = '';
  }
  const amountInput = $('#doc-receipt-payment-amount');
  amountInput.readOnly = paymentType === 'FULL';
  const balance = receiptSourceBalance();
  if (paymentType === 'FULL' && balance && (syncAmount || !amountInput.value)) {
    amountInput.value = balance.remaining.toFixed(2);
  }
  updateReceiptInstallmentWarning();
  updateReceiptBalanceFromSelection({ preserveAmount: true });
  updateDocumentPreview();
}

function updateReceiptBalanceFromSelection({ preserveAmount = false } = {}) {
  const summary = $('#receipt-balance-summary');
  const balance = receiptSourceBalance();
  if ($('#doc-type').value !== 'RC' || !balance) {
    summary?.classList.add('hidden');
    $('#receipt-installment-warning')?.classList.add('hidden');
    return;
  }
  const { total, paid, remaining } = balance;
  if (!preserveAmount || !$('#doc-receipt-payment-amount').value) {
    $('#doc-receipt-payment-amount').value = remaining.toFixed(2);
  }
  if (selectedReceiptPaymentType() === 'FULL') {
    $('#doc-receipt-payment-amount').value = remaining.toFixed(2);
  }
  const current = Math.max(Number($('#doc-receipt-payment-amount').value || 0), 0);
  const remainingAfter = Math.max(remaining - current, 0);
  const withholdingEnabled = $('#doc-receipt-withholding-enabled').checked;
  const enteredWithholding = $('#doc-receipt-withholding-amount').value;
  const withholding = withholdingEnabled
    ? (enteredWithholding === ''
      ? current * (Number($('#doc-receipt-withholding-rate').value || 0) / 100)
      : Math.max(Number(enteredWithholding || 0), 0))
    : 0;
  const transferFee = selectedReceiptPaymentMethod() === 'TRANSFER'
    ? Math.max(Number($('#doc-receipt-transfer-fee').value || 0), 0)
    : 0;
  const netReceived = Math.max(current - withholding - transferFee, 0);
  const paymentType = selectedReceiptPaymentType();
  const installmentText = paymentType === 'INSTALLMENT' && $('#doc-installment-number').value && $('#doc-installment-count').value
    ? ` · งวด ${$('#doc-installment-number').value}/${$('#doc-installment-count').value}`
    : '';
  $('#receipt-balance-summary-text').innerHTML = `
    <div class="receipt-summary-row"><span>ยอดงานทั้งหมด</span><strong>${money(total)}</strong></div>
    <div class="receipt-summary-row"><span>ชำระมาก่อนหน้านี้</span><strong>${money(paid)}</strong></div>
    <div class="receipt-summary-row"><span>ประเภทการชำระ</span><strong>${escapeHtml(RECEIPT_PAYMENT_TYPE_LABELS[paymentType])}</strong></div>
    <div class="receipt-summary-row current"><span>ยอดชำระครั้งนี้${escapeHtml(installmentText)}</span><strong>${money(current)}</strong></div>
    <div class="receipt-summary-row"><span>ช่องทางรับชำระ</span><strong>${escapeHtml(RECEIPT_PAYMENT_METHOD_LABELS[selectedReceiptPaymentMethod()])}</strong></div>
    ${withholdingEnabled ? `<div class="receipt-summary-row"><span>หัก ณ ที่จ่าย</span><strong>-${money(withholding)}</strong></div>` : ''}
    ${transferFee > 0 ? `<div class="receipt-summary-row"><span>ค่าธรรมเนียมโอน</span><strong>-${money(transferFee)}</strong></div>` : ''}
    ${withholding > 0 || transferFee > 0 ? `<div class="receipt-summary-row net"><span>ยอดรับสุทธิ</span><strong>${money(netReceived)}</strong></div>` : ''}
    <div class="receipt-summary-row remaining"><span>ยอดคงเหลือหลังรับชำระ</span><strong>${money(remainingAfter)}</strong></div>`;
  summary.classList.remove('hidden');
  updateReceiptInstallmentWarning();
}

function updateAdaptiveDocumentFields() {
  const type = $('#doc-type').value;
  const [title, description] = documentDetailCopy[type] || documentDetailCopy.QT;
  $('#wizard-details-title').textContent = title;
  $('#wizard-details-description').textContent = description;
  $('#doc-due-date-field').classList.toggle('hidden', !['IN', 'BN'].includes(type));
  $('#doc-term-days-field').classList.toggle('hidden', !['QT', 'BN'].includes(type));
  $('#preview-total-label').textContent = type === 'RC'
    ? 'ยอดรับสุทธิ'
    : type === 'BN'
      ? 'ยอดรวมใบวางบิล'
      : type === 'IN'
        ? 'ยอดรวมใบแจ้งหนี้'
        : 'ยอดรวมเอกสาร';
  $('#preview-summary-note').textContent = type === 'RC'
    ? 'ยอดหลังหัก ณ ที่จ่ายและค่าธรรมเนียม (ถ้ามี)'
    : type === 'BN'
      ? 'ใบวางบิลแสดงยอดเต็ม ภาษีหัก ณ ที่จ่ายบันทึกตอนออกใบเสร็จ'
      : 'ภาษีหัก ณ ที่จ่ายจะบันทึกเมื่อออกใบเสร็จรับเงิน';
  updateReceiptPaymentVisibility();
  updateSourceDrivenItems();
}

function updateAllowedDocumentTypes() {
  const customer = selectedCustomer();
  if (!customer) {
    $$('[data-doc-type-card]').forEach((card) => {
      card.disabled = Boolean(state.editingDocumentId);
      card.classList.remove('unavailable');
      card.classList.toggle('selected', card.dataset.docTypeCard === $('#doc-type').value);
    });
    $('#doc-customer-help').textContent = 'เลือกประเภทลูกค้าเพื่อให้ระบบแนะนำ Workflow ที่เหมาะสม';
    $('#document-flow-hint span').textContent = 'เลือกลูกค้าก่อน ระบบจะแนะนำขั้นตอนเอกสารให้อัตโนมัติ';
    updateAdaptiveDocumentFields();
    return;
  }
  const allowed = allowedTypesByCustomer[customer.customer_type] || ['QT'];
  $$('[data-doc-type-card]').forEach((card) => {
    const enabled = allowed.includes(card.dataset.docTypeCard);
    card.disabled = !enabled || Boolean(state.editingDocumentId);
    card.classList.toggle('unavailable', !enabled);
  });
  if (!allowed.includes($('#doc-type').value)) $('#doc-type').value = allowed[0];
  $$('[data-doc-type-card]').forEach((card) => card.classList.toggle('selected', card.dataset.docTypeCard === $('#doc-type').value));
  $('#document-flow-hint span').textContent = documentFlowCopy[customer.customer_type] || documentFlowCopy.general;
  $('#doc-customer-help').textContent = `${CUSTOMER_TYPE_LABELS[customer.customer_type]} · ระบบเปิดเฉพาะเอกสารที่เหมาะกับลูกค้าประเภทนี้`;
  updateAdaptiveDocumentFields();
}

async function selectDocumentType(type, { loadSources = true, applyDefaults = true, preferredSourceId = null } = {}) {
  const card = $(`[data-doc-type-card="${type}"]`);
  if (card?.disabled && !state.editingDocumentId) return;
  $('#doc-type').value = type;
  $$('[data-doc-type-card]').forEach((item) => item.classList.toggle('selected', item.dataset.docTypeCard === type));
  updateAdaptiveDocumentFields();
  if (applyDefaults && !state.editingDocumentId) {
    if (['QT','BN'].includes(type)) $('#doc-term-days').value = '15';
    if (type === 'QT' && !$('#doc-validity-days').value) $('#doc-validity-days').value = '15';
    if (type === 'BN' && !$('#doc-due-date').value) $('#doc-due-date').value = addDaysToInputDate($('#doc-date').value, 15);
  }
  if (type !== 'RC') {
    $('#doc-receipt-withholding-enabled').checked = false;
    $('#doc-receipt-withholding-amount').value = '';
  } else if (applyDefaults) {
    updateReceiptPaymentVisibility({ applyDefaults: true });
  }
  const sourceSelected = loadSources && !state.editingDocumentId
    ? await loadSourceDocuments({ preferredSourceId })
    : false;
  updateDocumentPreview();
  return sourceSelected;
}

function toDateInputValue(value) {
  if (!value) return '';
  return String(value).slice(0, 10);
}

function addDaysToInputDate(value, days) {
  if (!value) return '';
  const date = new Date(`${value}T12:00:00`);
  date.setDate(date.getDate() + Number(days || 0));
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function daysBetweenInputDates(start, end) {
  if (!start || !end) return 15;
  const startDate = new Date(`${String(start).slice(0, 10)}T12:00:00`);
  const endDate = new Date(`${String(end).slice(0, 10)}T12:00:00`);
  return Math.max(Math.round((endDate - startDate) / 86400000), 0);
}

function resetDocumentFormForCreate() {
  $('#document-form').reset();
  $('#doc-recalculate-due-field').classList.add('hidden');
  $$('[data-doc-type-card]').forEach((card) => {
    card.disabled = false;
    card.classList.remove('unavailable');
  });
  $('#document-items').innerHTML = '';
  $('#source-documents-list').innerHTML = '';
  $('#document-form-error').classList.add('hidden');
  $('#doc-date').value = today();
  $('#doc-discount').value = '0';
  $('#doc-type').value = 'QT';
  $('#doc-due-date').value = '';
  $('#doc-remarks').value = '';
  $('#doc-payment-terms').value = '';
  $('#doc-receipt-payment-amount').value = '';
  $('#doc-installment-number').value = '';
  $('#doc-installment-count').value = '';
  setReceiptPaymentType('FULL', { syncAmount: false });
  setReceiptPaymentMethod('TRANSFER', { applyDefaultFee: false });
  $('#doc-delivery-days').value = '';
  $('#doc-validity-days').value = '';
  $('#doc-term-days').value = '15';
  $('#doc-show-signature').checked = false;
  clearDocumentItemOrderUndo();
  updateSignatureOptionAvailability();
  for (let index = 0; index < 5; index += 1) addDocumentLine('item');
}


function documentModalSnapshot() {
  const safe = (selector) => $(selector)?.value || '';
  return JSON.stringify({
    mode: state.editingDocumentId ? 'edit' : 'create',
    documentType: safe('#doc-type'),
    customerId: safe('#doc-customer'),
    documentDate: safe('#doc-date'),
    dueDate: safe('#doc-due-date'),
    discount: safe('#doc-discount'),
    remarks: safe('#doc-remarks'),
    paymentTerms: safe('#doc-payment-terms'),
    deliveryDays: safe('#doc-delivery-days'),
    validityDays: safe('#doc-validity-days'),
    showSignature: Boolean($('#doc-show-signature')?.checked),
    receipt: {
      paymentType: selectedReceiptPaymentType(),
      paymentMethod: selectedReceiptPaymentMethod(),
      paymentAmount: safe('#doc-receipt-payment-amount'),
      installmentNumber: safe('#doc-installment-number'),
      installmentCount: safe('#doc-installment-count'),
      withholdingEnabled: Boolean($('#doc-receipt-withholding-enabled')?.checked),
      withholdingRate: safe('#doc-receipt-withholding-rate'),
      withholdingAmount: safe('#doc-receipt-withholding-amount'),
      transferFee: safe('#doc-receipt-transfer-fee'),
      paymentReceivedDate: safe('#doc-payment-received-date'),
      certificateNumber: safe('#doc-withholding-certificate-number'),
      certificateDate: safe('#doc-withholding-certificate-date')
    },
    sourceIds: selectedSourceInputs().map((input) => Number(input.value)).sort((a, b) => a - b),
    items: collectDocumentItems().map((item) => ({
      line_type: item.line_type,
      item_type: item.item_type || '',
      product_id: item.product_id || null,
      description: item.description || '',
      quantity: item.quantity || '',
      unit: item.unit || '',
      unit_price: item.unit_price || '',
      text_style: item.text_style || ''
    }))
  });
}

function rememberDocumentModalSnapshot() {
  state.documentModalInitialState = documentModalSnapshot();
}

function hasUnsavedDocumentChanges() {
  if ($('#document-modal')?.classList.contains('hidden')) return false;
  return state.documentModalInitialState !== documentModalSnapshot();
}

function confirmCloseDocumentModal() {
  const isCreateMode = !state.editingDocumentId;
  if (isCreateMode && hasUnsavedDocumentChanges()) {
    return confirm('ยืนยันยกเลิกการสร้างเอกสารใหม่หรือไม่? ข้อมูลที่กรอกไว้จะไม่ถูกบันทึก');
  }
  return true;
}

async function openDocumentModal(documentId = null, preferredType = null, preferredSourceId = null, metadataOnly = false) {
  const modalOpenSequence = ++state.documentModalOpenSequence;
  state.editingDocumentId = documentId ? Number(documentId) : null;
  state.editingOriginalCustomerId = null;
  state.editingMetadataOnly = Boolean(metadataOnly);
  state.documentWizardStep = 1;
  // Quick customer creation is optional. Never leave its expanded state
  // hanging over the next create/edit session.
  $('#doc-quick-customer').classList.add('hidden');
  $('#doc-new-customer-name').value = '';
  $('#doc-new-customer-phone').value = '';
  $$('#document-form input, #document-form select, #document-form textarea, #document-form button').forEach((element) => { element.disabled = false; });
  $('#document-form').reset();
  clearDocumentItemOrderUndo();
  $('#document-items').innerHTML = '';
  $('#source-documents-list').innerHTML = '';
  $('#document-form-error').classList.add('hidden');

  // เปิดหน้าต่างก่อนเสมอ: การโหลดลูกค้าต้องไม่ทำให้ผู้ใช้รู้สึกว่า
  // ปุ่มสร้างเอกสารกดไม่ติดหรือ Modal ค้างรอเครือข่าย.
  $('#document-modal').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  refreshIcons();
  const customerLoad = refreshDocumentCustomers();
  // Keep document history suggestions fresh without delaying the modal.
  // This also picks up items entered from another browser/session.
  refreshProductSuggestions().catch(() => undefined);

  if (state.editingDocumentId) {
    await customerLoad;
    if (modalOpenSequence !== state.documentModalOpenSequence) return;
    const result = await request(`/documents/${state.editingDocumentId}`);
    const doc = result.data;
    $('#document-modal-title').textContent = `แก้ไข ${doc.document_number}`;
    $('#document-modal-subtitle').textContent = 'ตรวจสอบและแก้ไขเฉพาะข้อมูลที่สถานะเอกสารอนุญาต';
    $('#save-document').innerHTML = '<i data-lucide="save"></i> ยืนยันการแก้ไข';
    $('#doc-type').value = doc.document_type;
    preserveEditingDocumentCustomer(doc);
    $('#doc-date').value = toDateInputValue(doc.document_date);
    $('#doc-due-date').value = toDateInputValue(doc.due_date);
    $('#doc-discount').value = doc.discount ?? 0;
    $('#doc-remarks').value = doc.remarks || '';
    $('#doc-payment-terms').value = doc.payment_terms || '';
    $('#doc-delivery-days').value = doc.delivery_days ?? '';
    $('#doc-validity-days').value = doc.quotation_validity_days ?? '';
    $('#doc-term-days').value = doc.document_type === 'QT'
      ? (doc.quotation_validity_days ?? 15)
      : (doc.document_type === 'BN' && doc.due_date ? daysBetweenInputDates(doc.document_date, doc.due_date) : 15);
    $('#doc-receipt-withholding-enabled').checked = Boolean(doc.withholding_is_actual) && Number(doc.withholding_amount || 0) > 0;
    $('#doc-receipt-withholding-rate').value = doc.withholding_rate ?? 0;
    $('#doc-receipt-withholding-amount').value = doc.withholding_amount ?? 0;
    $('#doc-receipt-transfer-fee').value = doc.transfer_fee ?? 0;
    $('#doc-payment-received-date').value = toDateInputValue(doc.payment_received_date || doc.document_date);
    $('#doc-withholding-certificate-number').value = doc.withholding_certificate_number || '';
    $('#doc-withholding-certificate-date').value = toDateInputValue(doc.withholding_certificate_date);
    $('#doc-receipt-payment-amount').value = doc.document_type === 'RC' ? (doc.grand_total ?? '') : '';
    $('#doc-installment-number').value = doc.installment_number ?? '';
    $('#doc-installment-count').value = doc.installment_count ?? '';
    setReceiptPaymentType(doc.receipt_payment_type || (doc.installment_number ? 'INSTALLMENT' : 'FULL'), { syncAmount: false });
    setReceiptPaymentMethod(doc.receipt_payment_method || 'TRANSFER', { applyDefaultFee: false });
    $('#doc-show-signature').checked = Boolean(doc.show_signature);
    updateSignatureOptionAvailability();
    doc.items.forEach((item) => addDocumentLine(item.line_type, item));
    $('#source-documents-box').classList.add('hidden');
    updateAllowedDocumentTypes();
    await selectDocumentType(doc.document_type, { loadSources: false, applyDefaults: false });
    if (state.editingMetadataOnly) {
      $('#document-modal-subtitle').textContent = 'แก้ไขวันที่เอกสาร วันครบกำหนด เงื่อนไข หมายเหตุ และลายเซ็น โดยไม่เปลี่ยนเลขเอกสารหรือยอดเงิน';
      $('#save-document').innerHTML = '<i data-lucide="save"></i> บันทึกข้อมูลประกอบ';
      $$('#document-form input, #document-form select, #document-form textarea, #document-form button').forEach((element) => { element.disabled = true; });
      $('#doc-recalculate-due-field').classList.toggle('hidden', !doc.due_date);
      ['#doc-date','#doc-due-date','#doc-term-days','#doc-recalculate-due','#doc-remarks','#doc-payment-terms','#doc-validity-days','#doc-show-signature','#save-document','#wizard-back','#wizard-next'].forEach((selector) => { const element = $(selector); if (element) element.disabled = false; });
      if (doc.document_type === 'RC') {
        ['input[name="doc-receipt-payment-type"]','input[name="doc-receipt-payment-method"]','#doc-installment-number','#doc-installment-count','#doc-receipt-withholding-enabled','#doc-receipt-withholding-rate','#doc-receipt-withholding-amount','#doc-receipt-transfer-fee','#doc-payment-received-date','#doc-withholding-certificate-number','#doc-withholding-certificate-date'].forEach((selector) => { $$(selector).forEach((element) => { element.disabled = false; }); });
      }
    }
    setWizardStep(2);
  } else {
    resetDocumentFormForCreate();
    $('#document-modal-title').textContent = 'สร้างเอกสารแบบง่าย';
    $('#document-modal-subtitle').textContent = 'เลือกงาน → กรอกรายละเอียด → ตรวจสอบและบันทึก';
    $('#save-document').innerHTML = '<i data-lucide="save"></i> ยืนยันและบันทึก';
    if (preferredSourceId) {
      await customerLoad;
      if (modalOpenSequence !== state.documentModalOpenSequence) return;
      const sourceResult = await request(`/documents/${preferredSourceId}`);
      $('#doc-customer').value = String(sourceResult.data.customer_id);
    }
    updateAllowedDocumentTypes();
    const preferredSourceSelected = await selectDocumentType(preferredType || 'QT', {
      loadSources: true,
      applyDefaults: true,
      preferredSourceId
    });
    if (preferredSourceId) {
      setWizardStep(2);
      if (!preferredSourceSelected) {
        showDocumentFormError('ไม่สามารถเลือกเอกสารต้นทางใบนี้ได้ กรุณากด “โหลดใหม่” หรือตรวจว่าสถานะเอกสารไม่ใช่ ยกเลิก ปฏิเสธ หรือชำระแล้ว');
      }
    } else {
      setWizardStep(1);
    }
  }

  updateDocumentPreview();
  rememberDocumentModalSnapshot();
  refreshIcons();
}

function closeDocumentModal(options = {}) {
  const { force = false } = options;
  if (!force && !confirmCloseDocumentModal()) return false;
  $('#document-modal').classList.add('hidden');
  document.body.style.overflow = '';
  state.editingDocumentId = null;
  state.editingOriginalCustomerId = null;
  state.editingMetadataOnly = false;
  state.documentWizardStep = 1;
  state.documentModalInitialState = null;
  return true;
}

bindReasonModal();
$$('[data-close-document]').forEach((element) => element.addEventListener('click', closeDocumentModal));
$$('[data-close-audit]').forEach((element) => element.addEventListener('click', closeAuditModal));
$$('[data-open-document]').forEach((element) => element.addEventListener('click', () => openDocumentModal().catch(showGlobalError)));
$('#quick-create').addEventListener('click', () => openDocumentModal().catch(showGlobalError));
$$('[data-start-document]').forEach((button) => button.addEventListener('click', () => openDocumentModal(null, button.dataset.startDocument).catch(showGlobalError)));

$$('[data-doc-type-card]').forEach((card) => card.addEventListener('click', () => {
  selectDocumentType(card.dataset.docTypeCard).catch(showGlobalError);
}));

function addDocumentLine(lineType = 'item', data = {}, insertAfterRow = null) {
  const row = document.createElement('div');
  row.className = `document-line ${lineType}-line`;
  row.dataset.lineType = lineType;
  row.dataset.productId = data.product_id || '';
  row.draggable = false;

  if (lineType === 'item') {
    row.innerHTML = `
      <div class="line-kind"><div class="line-order-controls"><label class="line-position-label"><span>ลำดับ</span><input class="line-position" type="number" min="1" step="1" inputmode="numeric" aria-label="ย้ายไปลำดับที่"></label><button class="move-line-up" type="button" aria-label="เลื่อนรายการขึ้น" title="เลื่อนขึ้น"><i data-lucide="arrow-up"></i></button><button class="move-line-down" type="button" aria-label="เลื่อนรายการลง" title="เลื่อนลง"><i data-lucide="arrow-down"></i></button><button class="drag-handle" type="button" aria-label="กดค้างแล้วลากเพื่อเรียงรายการ" title="กดค้างแล้วลากเพื่อเรียงรายการ"><i data-lucide="grip-vertical"></i></button></div><select class="line-item-type" aria-label="ประเภทรายการ"><option value="service">ค่าแรง</option><option value="product">สินค้า</option><option value="travel">เดินทาง</option><option value="other">อื่น ๆ</option></select></div>
      <div class="line-main">
        <input class="line-description" list="product-master-list" placeholder="ค้นหาจากคลัง หรือพิมพ์รายละเอียดสินค้า/บริการ" value="${escapeHtml(data.description || '')}">
        <div class="line-meta-row" style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:3px;">
          <input class="line-serial" placeholder="S/N (ถ้ามี) เช่น SN89421..." value="${escapeHtml(data.serial_number || '')}" style="font-size:12px;padding:3px 6px;border:1px solid var(--border);border-radius:4px;background:var(--bg);">
          <input class="line-warranty" placeholder="ประกัน เช่น 1 ปี, 3 เดือน" value="${escapeHtml(data.warranty_period || '')}" style="font-size:12px;padding:3px 6px;border:1px solid var(--border);border-radius:4px;background:var(--bg);">
        </div>
        <small>เลือกรายการเดิมเพื่อเติมหน่วยและราคาอัตโนมัติ</small>
      </div>
      <label class="mini-field"><span>จำนวน</span><input class="line-quantity" type="number" min="0.01" step="0.01" value="${data.quantity || 1}"></label>
      <label class="mini-field"><span>หน่วย</span><input class="line-unit" value="${escapeHtml(data.unit || 'งาน')}"></label>
      <label class="mini-field"><span>ราคา/หน่วย</span><input class="line-price" type="number" min="0" step="0.01" value="${data.unit_price || 0}"></label>
      <div class="line-total"><span>รวม</span><strong>฿0.00</strong></div>
      <div class="line-row-actions">
        <div class="insert-line-dropdown">
          <button class="insert-line-btn" type="button" aria-label="แทรกรายการต่อจากนี้" title="แทรกรายการต่อจากนี้"><i data-lucide="plus"></i></button>
          <div class="insert-line-menu hidden">
            <button type="button" class="insert-line-option" data-insert="item"><i data-lucide="plus"></i> สินค้า/บริการ</button>
            <button type="button" class="insert-line-option" data-insert="section"><i data-lucide="heading"></i> หัวข้อกลุ่ม</button>
            <button type="button" class="insert-line-option" data-insert="note"><i data-lucide="file-text"></i> หมายเหตุในรายการ</button>
          </div>
        </div>
        <button class="remove-line" type="button" aria-label="ลบรายการ" title="ลบรายการ"><i data-lucide="trash-2"></i></button>
      </div>`;
    $('.line-item-type', row).value = data.item_type || 'service';
  } else {
    row.innerHTML = `
      <div class="line-kind"><div class="line-order-controls"><label class="line-position-label"><span>ลำดับ</span><input class="line-position" type="number" min="1" step="1" inputmode="numeric" aria-label="ย้ายไปลำดับที่"></label><button class="move-line-up" type="button" aria-label="เลื่อนรายการขึ้น" title="เลื่อนขึ้น"><i data-lucide="arrow-up"></i></button><button class="move-line-down" type="button" aria-label="เลื่อนรายการลง" title="เลื่อนลง"><i data-lucide="arrow-down"></i></button><button class="drag-handle" type="button" aria-label="กดค้างแล้วลากเพื่อเรียงรายการ" title="กดค้างแล้วลากเพื่อเรียงรายการ"><i data-lucide="grip-vertical"></i></button></div><select class="line-type"><option value="${lineType}">${lineType === 'section' ? 'หัวข้อ' : 'หมายเหตุ'}</option><option value="item">คิดเงิน</option><option value="${lineType === 'section' ? 'note' : 'section'}">${lineType === 'section' ? 'หมายเหตุ' : 'หัวข้อ'}</option></select></div>
      <div class="line-main line-main-wide"><input class="line-description" placeholder="${lineType === 'section' ? 'ชื่อหัวข้อ เช่น งานติดตั้งสำนักงาน' : 'ข้อความหมายเหตุ'}" value="${escapeHtml(data.description || '')}"></div>
      <select class="line-style"><option value="${lineType === 'section' ? 'bold' : 'normal'}">${lineType === 'section' ? 'ตัวหนา' : 'ปกติ'}</option><option value="warning">ข้อความเตือน</option><option value="bold">ตัวหนา</option></select>
      <div class="line-row-actions">
        <div class="insert-line-dropdown">
          <button class="insert-line-btn" type="button" aria-label="แทรกรายการต่อจากนี้" title="แทรกรายการต่อจากนี้"><i data-lucide="plus"></i></button>
          <div class="insert-line-menu hidden">
            <button type="button" class="insert-line-option" data-insert="item"><i data-lucide="plus"></i> สินค้า/บริการ</button>
            <button type="button" class="insert-line-option" data-insert="section"><i data-lucide="heading"></i> หัวข้อกลุ่ม</button>
            <button type="button" class="insert-line-option" data-insert="note"><i data-lucide="file-text"></i> หมายเหตุในรายการ</button>
          </div>
        </div>
        <button class="remove-line" type="button" aria-label="ลบ" title="ลบ"><i data-lucide="trash-2"></i></button>
      </div>`;
    $('.line-style', row).value = data.text_style || (lineType === 'section' ? 'bold' : 'normal');
  }

  const insertBtn = $('.insert-line-btn', row);
  const insertMenu = $('.insert-line-menu', row);
  if (insertBtn && insertMenu) {
    insertBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      const wasHidden = insertMenu.classList.contains('hidden');
      $$('.insert-line-menu').forEach((menu) => menu.classList.add('hidden'));
      if (wasHidden) {
        insertMenu.classList.remove('hidden');
      }
    });

    $$('.insert-line-option', insertMenu).forEach((optionBtn) => {
      optionBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        insertMenu.classList.add('hidden');
        clearDocumentItemOrderUndo();
        const insertType = optionBtn.dataset.insert || 'item';
        addDocumentLine(insertType, {}, row);
        showToast(insertType === 'section' ? 'แทรกหัวข้อกลุ่มแล้ว' : insertType === 'note' ? 'แทรกหมายเหตุในรายการแล้ว' : 'แทรกรายการแล้ว');
      });
    });
  }

  $('.remove-line', row).addEventListener('click', () => {
    clearDocumentItemOrderUndo();
    row.remove();
    if (!$$('.document-line', $('#document-items')).length) addDocumentLine('item');
    refreshDocumentLineOrderControls();
    updateDocumentPreview();
  });
  $('.line-type', row)?.addEventListener('change', (event) => {
    const replacementType = event.target.value;
    const description = $('.line-description', row)?.value || '';
    const prevSibling = row.previousElementSibling;
    row.remove();
    if (prevSibling && prevSibling.parentNode === $('#document-items')) {
      addDocumentLine(replacementType, { description }, prevSibling);
    } else {
      addDocumentLine(replacementType, { description });
    }
  });
  $$('input,select', row).forEach((input) => input.addEventListener('input', updateDocumentPreview));
  if (lineType === 'item') {
    const descriptionInput = $('.line-description', row);
    const applySuggestedProduct = () => {
      const typedName = descriptionInput.value.trim().toLocaleLowerCase();
      const suggestions = state.productSuggestions.length ? state.productSuggestions : state.products;
      const product = suggestions.find((item) => (
        item.active !== false && String(item.name || '').trim().toLocaleLowerCase() === typedName
      ));

      // Do not leave a product ID attached when the user turns a suggested
      // item into a new line.  This is what allows the backend to save it as
      // a new catalog item after the document is saved.
      if (!product) {
        row.dataset.productId = '';
        return;
      }

      row.dataset.productId = product.product_id || product.id || '';
      $('.line-item-type', row).value = product.item_type;
      $('.line-unit', row).value = product.unit;
      $('.line-price', row).value = product.price;
      updateDocumentPreview();
    };
    // `input` supports selecting an option with mouse, keyboard, and mobile
    // browsers; `change` remains as a fallback for native datalist behavior.
    descriptionInput.addEventListener('input', applySuggestedProduct);
    descriptionInput.addEventListener('change', applySuggestedProduct);
  }
  $('.move-line-up', row).addEventListener('click', () => moveDocumentLine(row, getDocumentLines().indexOf(row) - 1));
  $('.move-line-down', row).addEventListener('click', () => moveDocumentLine(row, getDocumentLines().indexOf(row) + 1));
  const positionInput = $('.line-position', row);
  const applyTypedPosition = () => {
    const value = positionInput.value.trim();
    if (!value) return refreshDocumentLineOrderControls();
    return moveDocumentLine(row, Number(value) - 1);
  };
  positionInput.addEventListener('change', applyTypedPosition);
  positionInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      applyTypedPosition();
      positionInput.blur();
    }
  });

  const dragHandle = $('.drag-handle', row);
  const armDrag = (event) => {
    if (event.button !== 0 || dragHandle.disabled) return;
    // Chrome starts HTML5 drag from the element that receives the pointer.
    // The old implementation made the button draggable, while the code moved
    // its parent row; that combination is unreliable.  Arm the row only for
    // this press so typing in every other field can never move it by mistake.
    activeDocumentLineDrag = row;
    row.dataset.dragArmed = 'true';
    row.draggable = true;
  };
  dragHandle.addEventListener('pointerdown', armDrag);
  dragHandle.addEventListener('mousedown', armDrag);
  row.addEventListener('dragstart', (event) => {
    if (row.dataset.dragArmed !== 'true' || dragHandle.disabled) {
      event.preventDefault();
      return;
    }
    activeDocumentLineDragOrder = getDocumentLines();
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', 'document-line');
    row.classList.add('dragging');
  });
  row.addEventListener('dragend', () => {
    if (activeDocumentLineDragOrder && !sameDocumentLineOrder(activeDocumentLineDragOrder, getDocumentLines())) {
      setDocumentItemOrderUndo(activeDocumentLineDragOrder);
      showToast('เรียงลำดับแล้ว กดย้อนกลับได้หากต้องการ');
    }
    activeDocumentLineDragOrder = null;
    resetDocumentLineDrag(row);
    refreshDocumentLineOrderControls();
    updateDocumentPreview();
  });
  if (insertAfterRow && insertAfterRow.parentNode === $('#document-items')) {
    insertAfterRow.after(row);
  } else {
    $('#document-items').appendChild(row);
  }
  configureDocumentLineDrag(row);
  refreshDocumentLineOrderControls();
  updateDocumentPreview();
  refreshIcons();
  if (insertAfterRow) {
    const desc = $('.line-description', row);
    if (desc) desc.focus();
  }
}

let activeDocumentLineDrag = null;
let activeDocumentLineDragOrder = null;
let documentItemOrderUndo = null;

function getDocumentLines() {
  return $$('.document-line', $('#document-items'));
}

function sameDocumentLineOrder(left, right) {
  return left.length === right.length && left.every((row, index) => row === right[index]);
}

function setDocumentItemOrderUndo(lines) {
  documentItemOrderUndo = [...lines];
  $('#undo-item-order')?.classList.remove('hidden');
}

function clearDocumentItemOrderUndo() {
  documentItemOrderUndo = null;
  $('#undo-item-order')?.classList.add('hidden');
}

function refreshDocumentLineOrderControls() {
  const lines = getDocumentLines();
  lines.forEach((row, index) => {
    const position = $('.line-position', row);
    if (position && document.activeElement !== position) position.value = String(index + 1);
    if (position) {
      position.max = String(lines.length);
      position.disabled = state.editingMetadataOnly;
    }
    const up = $('.move-line-up', row);
    const down = $('.move-line-down', row);
    if (up) up.disabled = state.editingMetadataOnly || index === 0;
    if (down) down.disabled = state.editingMetadataOnly || index === lines.length - 1;
    const insertBtn = $('.insert-line-btn', row);
    if (insertBtn) insertBtn.disabled = state.editingMetadataOnly;
    const removeBtn = $('.remove-line', row);
    if (removeBtn) removeBtn.disabled = state.editingMetadataOnly;
    configureDocumentLineDrag(row);
  });
}

function moveDocumentLine(row, requestedIndex, { notify = true } = {}) {
  const lines = getDocumentLines();
  const currentIndex = lines.indexOf(row);
  const numericIndex = Number(requestedIndex);
  if (currentIndex < 0 || !Number.isFinite(numericIndex) || state.editingMetadataOnly) {
    refreshDocumentLineOrderControls();
    return false;
  }
  const targetIndex = Math.min(Math.max(Math.trunc(numericIndex), 0), lines.length - 1);
  if (targetIndex === currentIndex) {
    refreshDocumentLineOrderControls();
    return false;
  }
  setDocumentItemOrderUndo(lines);
  const remaining = lines.filter((line) => line !== row);
  $('#document-items').insertBefore(row, remaining[targetIndex] || null);
  refreshDocumentLineOrderControls();
  updateDocumentPreview();
  if (notify) showToast(`ย้ายรายการไปลำดับ ${targetIndex + 1} แล้ว`);
  return true;
}

function undoDocumentItemOrder() {
  if (!documentItemOrderUndo) return;
  const lines = documentItemOrderUndo.filter((row) => row.isConnected);
  if (!lines.length) return clearDocumentItemOrderUndo();
  lines.forEach((row) => $('#document-items').appendChild(row));
  clearDocumentItemOrderUndo();
  refreshDocumentLineOrderControls();
  updateDocumentPreview();
  showToast('ย้อนกลับลำดับรายการแล้ว');
}

function resetDocumentLineDrag(row = activeDocumentLineDrag) {
  if (!row) return;
  row.dataset.dragArmed = 'false';
  row.draggable = false;
  row.classList.remove('dragging');
  if (activeDocumentLineDrag === row) activeDocumentLineDrag = null;
}

function getDragAfterElement(container, y) {
  return $$('.document-line:not(.dragging)', container).reduce((closest, child) => {
    const box = child.getBoundingClientRect();
    const offset = y - box.top - box.height / 2;
    if (offset < 0 && offset > closest.offset) return { offset, element: child };
    return closest;
  }, { offset: Number.NEGATIVE_INFINITY, element: null }).element;
}

function configureDocumentLineDrag(row) {
  const handle = $('.drag-handle', row);
  if (!handle) return;
  const disabled = state.editingMetadataOnly;
  // A line becomes draggable only while its 6-dot handle is being held.
  // Keeping the row locked at every other time prevents accidental movement.
  resetDocumentLineDrag(row);
  handle.draggable = false;
  handle.disabled = disabled;
  handle.setAttribute('aria-disabled', String(disabled));
  handle.title = disabled ? 'โหมดนี้แก้ไขได้เฉพาะข้อมูลเอกสาร' : 'กดค้างแล้วลากเพื่อเรียงรายการ';
  handle.setAttribute('aria-label', handle.title);
}

$('#document-items').addEventListener('dragover', (event) => {
  event.preventDefault();
  const dragging = $('.document-line.dragging');
  if (!dragging) return;
  const afterElement = getDragAfterElement($('#document-items'), event.clientY);
  if (afterElement == null) $('#document-items').appendChild(dragging);
  else $('#document-items').insertBefore(dragging, afterElement);
});

// A row is draggable only while its handle is held. No form input can start a
// drag accidentally, and the row returns to its safe state on release.
document.addEventListener('pointerup', () => resetDocumentLineDrag());
document.addEventListener('pointercancel', () => resetDocumentLineDrag());
window.addEventListener('blur', () => resetDocumentLineDrag());
document.addEventListener('click', (event) => {
  if (!event.target.closest('.insert-line-dropdown')) {
    $$('.insert-line-menu').forEach((menu) => menu.classList.add('hidden'));
  }
});

$('#undo-item-order').addEventListener('click', undoDocumentItemOrder);
$('#add-item').addEventListener('click', () => { clearDocumentItemOrderUndo(); addDocumentLine('item'); });
$('#add-section').addEventListener('click', () => { clearDocumentItemOrderUndo(); addDocumentLine('section'); });
$('#add-note').addEventListener('click', () => { clearDocumentItemOrderUndo(); addDocumentLine('note'); });
$('#toggle-advanced-lines').addEventListener('click', () => $('#advanced-line-actions').classList.toggle('hidden'));

function collectDocumentItems() {
  if (sourceDrivenDocument()) return [];
  return $$('.document-line', $('#document-items')).map((row) => {
    const lineType = row.dataset.lineType;
    if (lineType !== 'item') {
      return {
        line_type: lineType,
        description: $('.line-description', row).value,
        text_style: $('.line-style', row).value
      };
    }
    return {
      line_type: 'item',
      item_type: $('.line-item-type', row).value,
      product_id: row.dataset.productId ? Number(row.dataset.productId) : null,
      description: $('.line-description', row).value,
      serial_number: $('.line-serial', row)?.value?.trim() || null,
      warranty_period: $('.line-warranty', row)?.value?.trim() || null,
      quantity: $('.line-quantity', row).value,
      unit: $('.line-unit', row).value,
      unit_price: $('.line-price', row).value,
      text_style: 'normal'
    };
  }).filter((item) => item.description.trim());
}

function updateDocumentPreview() {
  let product = 0;
  let service = 0;
  let other = 0;
  $$('.document-line.item-line', $('#document-items')).forEach((row) => {
    const lineTotal = (Number($('.line-quantity', row)?.value) || 0) * (Number($('.line-price', row)?.value) || 0);
    const totalElement = $('.line-total strong', row);
    if (totalElement) totalElement.textContent = money(lineTotal);
    const type = $('.line-item-type', row)?.value;
    if (type === 'product') product += lineTotal;
    else if (type === 'service') service += lineTotal;
    else other += lineTotal;
  });

  if (sourceDrivenDocument() || $('#doc-type').value === 'BN') {
    product = 0;
    service = 0;
    other = $('#doc-type').value === 'RC'
      ? (Number($('#doc-receipt-payment-amount').value) || 0)
      : selectedSourceTotal();
  }

  const subtotal = product + service + other;
  const grandTotal = Math.max(subtotal - (Number($('#doc-discount').value) || 0), 0);
  let withholding = 0;
  let transferFee = 0;

  // ภาษีหัก ณ ที่จ่ายคำนวณเฉพาะใบเสร็จรับเงิน (RC)
  if ($('#doc-type').value === 'RC') {
    transferFee = selectedReceiptPaymentMethod() === 'TRANSFER'
      ? Number($('#doc-receipt-transfer-fee').value) || 0
      : 0;
    if ($('#doc-receipt-withholding-enabled').checked) {
      const enteredAmount = $('#doc-receipt-withholding-amount').value;
      withholding = enteredAmount === ''
        ? grandTotal * (Number($('#doc-receipt-withholding-rate').value) || 0) / 100
        : Number(enteredAmount) || 0;
    }
  }

  const netTotal = Math.max(grandTotal - withholding - transferFee, 0);
  $('#preview-product').textContent = money(product);
  $('#preview-service').textContent = money(service);
  $('#preview-subtotal').textContent = money(subtotal);
  $('#preview-total').textContent = money(netTotal);
}

$('#doc-discount').addEventListener('input', updateDocumentPreview);
$('#doc-show-signature').addEventListener('change', updateSignatureOptionAvailability);
[
  '#doc-receipt-withholding-enabled',
  '#doc-receipt-withholding-rate',
  '#doc-receipt-withholding-amount',
  '#doc-receipt-transfer-fee',
  '#doc-receipt-payment-amount'
].forEach((selector) => $(selector).addEventListener('input', () => {
  updateReceiptWithholdingVisibility();
  updateReceiptBalanceFromSelection({ preserveAmount: true });
  updateDocumentPreview();
}));
$$('input[name="doc-receipt-payment-type"]').forEach((input) => input.addEventListener('change', () => {
  updateReceiptPaymentTypeVisibility({ syncAmount: true });
}));
$$('input[name="doc-receipt-payment-method"]').forEach((input) => input.addEventListener('change', () => {
  updateReceiptPaymentMethodVisibility({ applyDefaultFee: true });
}));
['#doc-installment-number', '#doc-installment-count'].forEach((selector) => $(selector).addEventListener('input', () => {
  updateReceiptBalanceFromSelection({ preserveAmount: true });
}));
$('#doc-date').addEventListener('change', () => {
  if ($('#doc-type').value === 'RC' && !$('#doc-payment-received-date').value) {
    $('#doc-payment-received-date').value = $('#doc-date').value;
  }
  if (!state.editingDocumentId && $('#doc-type').value === 'BN') {
    $('#doc-due-date').value = addDaysToInputDate($('#doc-date').value, $('#doc-term-days').value || 15);
  }
});

$('#doc-term-days').addEventListener('input', () => {
  const days = Math.max(Number($('#doc-term-days').value) || 0, 0);
  if ($('#doc-type').value === 'QT') $('#doc-validity-days').value = String(days);
  if ($('#doc-type').value === 'BN') $('#doc-due-date').value = addDaysToInputDate($('#doc-date').value, days);
});
$('#doc-validity-days').addEventListener('input', () => {
  if ($('#doc-type').value === 'QT') $('#doc-term-days').value = $('#doc-validity-days').value || '0';
});
$('#doc-due-date').addEventListener('change', () => {
  if ($('#doc-type').value === 'BN') $('#doc-term-days').value = String(daysBetweenInputDates($('#doc-date').value, $('#doc-due-date').value));
});

$('#doc-refresh-customers').addEventListener('click', () => refreshDocumentCustomers().then((loaded) => {
  if (loaded) showToast('อัปเดตรายชื่อลูกค้าแล้ว');
}));
$('#doc-retry-customers').addEventListener('click', () => refreshDocumentCustomers());
$('#doc-toggle-quick-customer').addEventListener('click', () => $('#doc-quick-customer').classList.remove('hidden'));
$('#doc-cancel-quick-customer').addEventListener('click', () => $('#doc-quick-customer').classList.add('hidden'));
$('#doc-save-quick-customer').addEventListener('click', async () => {
  const name = $('#doc-new-customer-name').value.trim();
  if (!name) return showToast('กรุณาระบุชื่อลูกค้า', 'warning');
  try {
    const result = await request('/customers', { method:'POST', body:JSON.stringify({
      name,
      customer_type: $('#doc-new-customer-type').value,
      phone: $('#doc-new-customer-phone').value.trim(),
      withholding_enabled:false,
      withholding_rate:3,
      withholding_basis:'full',
      withholding_threshold:0,
      receipt_transfer_fee:0
    }) });
    await refreshDocumentCustomers(result.data.id);
    $('#doc-quick-customer').classList.add('hidden');
    $('#doc-new-customer-name').value = '';
    $('#doc-new-customer-phone').value = '';
    showToast('เพิ่มและเลือกลูกค้าใหม่แล้ว');
  } catch (error) { showGlobalError(error); }
});

function sourceSelectionCopy(type) {
  const customer = selectedCustomer();
  const cType = customer?.customer_type || 'general';
  if (type === 'BN') return ['เลือกใบแจ้งหนี้ที่ต้องการรวมวางบิล', 'เลือกใบแจ้งหนี้ได้หลายใบ ระบบจะรวมยอดและป้องกันการวางบิลซ้ำ'];
  if (type === 'RC') {
    if (cType === 'private') {
      return [
        'เลือกใบแจ้งหนี้ที่ลูกค้าชำระ',
        '🔒 ลูกค้าบริษัท/นิติบุคคล: ออกใบเสร็จจาก "ใบแจ้งหนี้ (IN)" เท่านั้น ไม่สามารถเลือกใบวางบิล (BN) ได้ เพื่อให้มีรายละเอียดสินค้า/บริการและภาษีครบถ้วน'
      ];
    }
    if (cType === 'government') {
      return [
        'เลือกเอกสารที่หน่วยงานชำระ',
        'หน่วยงานราชการ: ออกใบเสร็จจาก "ใบเสนอราคา (QT)" หรือ "ใบส่งมอบงาน (DO)" ได้ตามที่หน่วยงานกำหนด'
      ];
    }
    return ['เลือกเอกสารที่ลูกค้าชำระ', 'ลูกค้าทั่วไป: เลือกใบแจ้งหนี้ (IN), ใบเสนอราคา (QT) หรือใบส่งของ (DO)'];
  }
  if (type === 'DO') return ['เลือกใบเสนอราคาที่ส่งมอบ', 'ระบบคัดลอกรายการและจำนวนจากใบเสนอราคา'];
  if (type === 'IN') return ['เลือกใบเสนอราคาหรือใบส่งมอบงาน', 'ระบบคัดลอกรายการ ลูกค้า จำนวน และยอดมาให้อัตโนมัติ'];
  return ['เลือกเอกสารต้นทาง', 'ระบบจะเชื่อมสถานะและข้อมูลให้อัตโนมัติ'];
}

function sourceEmptyMessage(targetType) {
  const customer = selectedCustomer();
  const cType = customer?.customer_type || 'general';
  if (targetType === 'BN') return 'ไม่พบใบแจ้งหนี้ที่พร้อมนำมาวางบิล หรือใบแจ้งหนี้ถูกรวมวางบิลไปแล้ว';
  if (targetType === 'RC') {
    if (cType === 'private') {
      return 'ไม่พบใบแจ้งหนี้ (IN) ที่พร้อมรับชำระของลูกค้ารายนี้ (ระบบล็อกเงื่อนไขลูกค้าบริษัท/นิติบุคคล ให้ออกใบเสร็จจาก "ใบแจ้งหนี้ (IN)" เท่านั้น ไม่สามารถเลือกใบวางบิล BN ได้ เพื่อป้องกันยอดซ้ำซ้อนและให้รายการสินค้าแสดงครบถ้วน)';
    }
    if (cType === 'government') {
      return 'ไม่พบเอกสาร (ใบเสนอราคา QT หรือใบส่งมอบงาน DO) ที่พร้อมรับชำระของหน่วยงานนี้';
    }
    return 'ไม่พบเอกสารที่พร้อมรับชำระ หรือเอกสารถูกบันทึกรับชำระครบตามยอดแล้ว';
  }
  if (targetType === 'DO') return 'ไม่พบใบเสนอราคาที่พร้อมนำมาสร้างใบส่งมอบ';
  if (targetType === 'IN') return 'ไม่พบใบเสนอราคาหรือใบส่งมอบงานที่พร้อมนำมาแจ้งหนี้ คุณยังเพิ่มรายการเองเพื่อสร้างใบแจ้งหนี้โดยตรงได้';
  return 'ยังไม่มีเอกสารต้นทางที่พร้อมใช้งาน';
}

async function loadSourceDocuments({ preferredSourceId = null } = {}) {
  if (state.editingDocumentId) {
    $('#source-documents-box').classList.add('hidden');
    return false;
  }
  const requestSequence = ++state.sourceRequestSequence;
  updateAllowedDocumentTypes();
  const customerId = $('#doc-customer').value;
  const targetType = $('#doc-type').value;
  const box = $('#source-documents-box');
  const list = $('#source-documents-list');
  const empty = $('#source-empty-help');
  list.innerHTML = '';
  empty.classList.add('hidden');
  if (!customerId || targetType === 'QT') {
    box.classList.add('hidden');
    updateSourceDrivenItems();
    return false;
  }

  const [title, description] = sourceSelectionCopy(targetType);
  $('#source-box-title').textContent = title;
  $('#source-box-description').textContent = description;
  box.classList.remove('hidden');
  $('#source-direct-banner')?.classList.add('hidden');
  if (targetType === 'BN') {
    $('#source-documents-clear')?.classList.add('hidden');
  } else {
    $('#source-documents-clear')?.classList.remove('hidden');
  }
  list.innerHTML = '<div class="source-loading"><i data-lucide="loader-circle"></i><span>กำลังโหลดเอกสารต้นทางล่าสุด...</span></div>';
  refreshIcons();
  const result = await request(`/documents/sources?target_type=${targetType}&customer_id=${customerId}`, { cache: 'no-store' });
  if (requestSequence !== state.sourceRequestSequence) return false;
  const rows = Array.isArray(result.data) ? result.data : [];
  list.innerHTML = '';

  if (!rows.length) {
    $('#source-empty-message').textContent = sourceEmptyMessage(targetType);
    empty.classList.remove('hidden');
    updateSourceDrivenItems();
    refreshIcons();
    return false;
  }

  const inputType = targetType === 'BN' ? 'checkbox' : 'radio';
  list.innerHTML = rows.map((documentRow) => `
    <label class="source-option source-document-card" for="source-document-${documentRow.id}">
      <input id="source-document-${documentRow.id}" type="${inputType}" name="source-document" value="${documentRow.id}" data-total="${Number(documentRow.grand_total || 0)}" data-paid="${Number(documentRow.paid_total || 0)}" data-remaining="${Number(documentRow.remaining_total ?? documentRow.grand_total ?? 0)}">
      <span class="source-check"><i data-lucide="check"></i></span>
      <span class="source-document-copy"><strong>${escapeHtml(documentRow.document_number)}</strong><small>${DOC_LABELS[documentRow.document_type]} · ${dateThai(documentRow.document_date)}</small></span>
      <strong class="source-amount">${targetType === 'RC' ? `คงเหลือ ${money(documentRow.remaining_total ?? documentRow.grand_total)}` : money(documentRow.grand_total)}</strong>
    </label>`).join('');
  $$('input', list).forEach((input) => input.addEventListener('change', () => {
    $('#source-direct-banner')?.classList.add('hidden');
    updateSourceDrivenItems();
    updateReceiptBalanceFromSelection();
    updateDocumentPreview();
  }));
  const preferredInput = preferredSourceId
    ? $(`#source-documents-list input[value="${Number(preferredSourceId)}"]`)
    : null;
  if (preferredInput) preferredInput.checked = true;
  refreshIcons();
  updateSourceDrivenItems();
  updateReceiptBalanceFromSelection();
  updateDocumentPreview();
  return Boolean(preferredInput);
}

$('#source-documents-refresh').addEventListener('click', () => {
  loadSourceDocuments().catch(showGlobalError);
});

$('#doc-customer').addEventListener('change', () => {
  updateAllowedDocumentTypes();
  if (!state.editingDocumentId) {
    updateReceiptPaymentVisibility({ applyDefaults: true });
    loadSourceDocuments().catch(showGlobalError);
  }
  updateDocumentPreview();
});

function showDocumentFormError(message) {
  const errorBox = $('#document-form-error');
  errorBox.textContent = message;
  errorBox.classList.remove('hidden');
  errorBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function validateWizardStep(step) {
  if (step === 1) {
    if (!$('#doc-customer').value) return 'กรุณาเลือกลูกค้า';
    if (!$('#doc-date').value) return 'กรุณาระบุวันที่เอกสาร';
    const customer = selectedCustomer();
    if (!customer || !(allowedTypesByCustomer[customer.customer_type] || []).includes($('#doc-type').value)) {
      return 'ประเภทเอกสารนี้ไม่เหมาะกับลูกค้าที่เลือก';
    }
    const type = $('#doc-type').value;
    const sourceCount = selectedSourceInputs().length;
    if (type === 'BN' && sourceCount === 0) return 'ใบวางบิลต้องเลือกใบแจ้งหนี้อย่างน้อย 1 ใบ';
    if (type !== 'BN' && sourceCount > 1) return 'เอกสารประเภทนี้เลือกเอกสารต้นทางได้เพียง 1 ใบ';
  }
  if (step === 2) {
    const type = $('#doc-type').value;
    const sourceCount = selectedSourceInputs().length;
    const items = collectDocumentItems();
    if (sourceCount === 0 && items.length === 0) return 'กรุณาเพิ่มรายการสินค้า/บริการ หรือเลือกเอกสารต้นทาง';
    const emptyItem = items.find((item) => item.line_type === 'item' && (!item.description || Number(item.quantity) <= 0));
    if (emptyItem) return 'กรุณาตรวจรายละเอียดและจำนวนของรายการสินค้า/บริการ';
    if (type === 'RC' && !$('#doc-payment-received-date').value) return 'กรุณาระบุวันที่รับชำระ';
    if (type === 'RC' && sourceCount > 0 && Number($('#doc-receipt-payment-amount').value) <= 0) return 'กรุณาระบุยอดรับชำระครั้งนี้';
    if (type === 'RC' && sourceCount > 0) {
      const balance = receiptSourceBalance();
      if (balance && Number($('#doc-receipt-payment-amount').value) > balance.remaining + 0.005) return 'ยอดที่ชำระครั้งนี้ต้องไม่เกินยอดคงเหลือ';
      if (selectedReceiptPaymentType() === 'INSTALLMENT') {
        if (!$('#doc-installment-number').value || !$('#doc-installment-count').value) return 'กรุณาระบุงวดปัจจุบันและจำนวนงวดทั้งหมด';
        if (Number($('#doc-installment-number').value) > Number($('#doc-installment-count').value)) return 'งวดปัจจุบันต้องไม่มากกว่าจำนวนงวดทั้งหมด';
        if (updateReceiptInstallmentWarning()) return 'ยังไม่พบการชำระงวดที่ 1 กรุณาบันทึกงวดที่ 1 ก่อน หรือเปลี่ยนเป็นชำระบางส่วน';
      }
    }
  }
  return '';
}

function reviewRow(label, value, strong = false) {
  return `<div class="review-row"><span>${escapeHtml(label)}</span><${strong ? 'strong' : 'b'}>${escapeHtml(String(value || '-'))}</${strong ? 'strong' : 'b'}></div>`;
}

function renderDocumentReview() {
  const type = $('#doc-type').value;
  const customer = selectedCustomer();
  const originalCustomer = state.editingDocumentId && state.editingOriginalCustomerId
    ? state.documentCustomers.find((item) => Number(item.id) === state.editingOriginalCustomerId)
    : null;
  const sources = selectedSourceInputs();
  const items = collectDocumentItems();
  const sourceNames = sources.map((input) => $('.source-document-copy strong', input.closest('label'))?.textContent || input.value);
  const receiptDetails = type === 'RC' ? `
    <section class="review-card"><h4><i data-lucide="badge-dollar-sign"></i> ข้อมูลรับชำระ</h4>
      ${reviewRow('วันที่รับชำระ', dateThai($('#doc-payment-received-date').value))}
      ${reviewRow('ประเภทการชำระ', RECEIPT_PAYMENT_TYPE_LABELS[selectedReceiptPaymentType()])}
      ${reviewRow('ช่องทางรับชำระ', RECEIPT_PAYMENT_METHOD_LABELS[selectedReceiptPaymentMethod()])}
      ${reviewRow('ยอดที่ลูกค้าชำระครั้งนี้', money($('#doc-receipt-payment-amount').value || 0))}
      ${selectedReceiptPaymentType() === 'INSTALLMENT' ? reviewRow('งวด', `${$('#doc-installment-number').value}/${$('#doc-installment-count').value}`) : ''}
      ${reviewRow('หัก ณ ที่จ่าย', $('#doc-receipt-withholding-enabled').checked ? `${$('#doc-receipt-withholding-rate').value || 0}%` : 'ไม่หัก')}
      ${reviewRow('ค่าธรรมเนียมโอน', money($('#doc-receipt-transfer-fee').value || 0))}
    </section>` : '';

  $('#document-review').innerHTML = `
    <div class="review-grid">
      <section class="review-card review-total summary-card"><h4><i data-lucide="calculator"></i> ยอดสรุปการเงิน</h4>
        ${reviewRow('รวมก่อนส่วนลด', $('#preview-subtotal').textContent)}
        ${reviewRow('ส่วนลด', money($('#doc-discount').value || 0))}
        ${type === 'RC' && $('#doc-receipt-withholding-enabled').checked ? reviewRow('หัก ณ ที่จ่าย', `-${money($('#doc-receipt-withholding-amount').value || 0)}`) : ''}
        ${type === 'RC' && Number($('#doc-receipt-transfer-fee').value || 0) > 0 ? reviewRow('ค่าธรรมเนียมโอน', `-${money($('#doc-receipt-transfer-fee').value || 0)}`) : ''}
        ${reviewRow($('#preview-total-label').textContent, $('#preview-total').textContent, true)}
      </section>
      <section class="review-card review-primary"><h4><i data-lucide="file-check-2"></i> เอกสาร</h4>
        ${reviewRow('ประเภท', DOC_LABELS[type], true)}
        ${reviewRow('ลูกค้า', customer?.name || originalCustomer?.name || '-')}
        ${reviewRow('วันที่เอกสาร', dateThai($('#doc-date').value))}
        ${['IN', 'BN'].includes(type) ? reviewRow('ครบกำหนด', $('#doc-due-date').value ? dateThai($('#doc-due-date').value) : 'ไม่ระบุ') : ''}
      </section>
      <section class="review-card"><h4><i data-lucide="link-2"></i> ที่มาของข้อมูล</h4>
        ${reviewRow('เอกสารต้นทาง', sourceNames.length ? sourceNames.join(', ') : 'สร้างรายการใหม่ (ไม่มีเอกสารต้นทาง)')}
        ${reviewRow('จำนวนรายการ', sourceNames.length ? `ดึงอัตโนมัติจาก ${sourceNames.length} เอกสาร` : `${items.filter((item) => item.line_type === 'item').length} รายการ`)}
        ${reviewRow('หมายเหตุ', $('#doc-remarks').value || 'ไม่มี')}
        ${reviewRow('ลายเซ็นในเอกสาร', $('#doc-show-signature').checked ? 'แสดงลายเซ็นที่บันทึกไว้' : 'ไม่แสดง / เซ็นด้วยมือ')}
      </section>
      ${receiptDetails}
    </div>`;
  refreshIcons();
}

$('#wizard-next').addEventListener('click', () => {
  const error = validateWizardStep(state.documentWizardStep);
  if (error) return showDocumentFormError(error);
  if (state.documentWizardStep === 2) renderDocumentReview();
  setWizardStep(state.documentWizardStep + 1);
});

$('#wizard-back').addEventListener('click', () => setWizardStep(state.documentWizardStep - 1));

$('#document-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('#save-document');
  if (button.disabled || button.classList.contains('is-busy')) return;
  const errorBox = $('#document-form-error');
  errorBox.classList.add('hidden');
  const validationError = validateWizardStep(2);
  if (validationError) {
    setWizardStep(2);
    showDocumentFormError(validationError);
    return;
  }
  button.disabled = true;
  setBusy(button, true);
  button.innerHTML = '<i data-lucide="loader-circle" class="spin"></i> กำลังบันทึก...';
  refreshIcons();
  try {
    const customerId = documentCustomerId();
    if (!customerId) {
      setWizardStep(1);
      showDocumentFormError('ไม่พบรหัสลูกค้าของเอกสาร กรุณาเลือกลูกค้าก่อนบันทึก');
      return;
    }
    const sourceIds = state.editingDocumentId ? [] : selectedSourceInputs().map((input) => Number(input.value));
    const payload = {
      document_type: $('#doc-type').value,
      document_date: $('#doc-date').value,
      due_date: $('#doc-due-date').value || null,
      customer_id: customerId,
      discount: $('#doc-discount').value || 0,
      remarks: $('#doc-remarks').value,
      payment_terms: $('#doc-payment-terms').value,
      delivery_days: $('#doc-delivery-days').value ? Number($('#doc-delivery-days').value) : null,
      quotation_validity_days: $('#doc-validity-days').value ? Number($('#doc-validity-days').value) : null,
      receipt_withholding_enabled: $('#doc-type').value === 'RC' ? $('#doc-receipt-withholding-enabled').checked : false,
      receipt_withholding_rate: $('#doc-type').value === 'RC' ? ($('#doc-receipt-withholding-rate').value || 0) : 0,
      receipt_withholding_amount: $('#doc-type').value === 'RC' && $('#doc-receipt-withholding-amount').value !== ''
        ? $('#doc-receipt-withholding-amount').value
        : undefined,
      receipt_transfer_fee: $('#doc-type').value === 'RC' ? ($('#doc-receipt-transfer-fee').value || 0) : 0,
      receipt_payment_amount: $('#doc-type').value === 'RC' ? ($('#doc-receipt-payment-amount').value || undefined) : undefined,
      receipt_payment_type: $('#doc-type').value === 'RC' ? selectedReceiptPaymentType() : undefined,
      receipt_payment_method: $('#doc-type').value === 'RC' ? selectedReceiptPaymentMethod() : undefined,
      installment_number: $('#doc-type').value === 'RC' && selectedReceiptPaymentType() === 'INSTALLMENT' && $('#doc-installment-number').value ? Number($('#doc-installment-number').value) : null,
      installment_count: $('#doc-type').value === 'RC' && selectedReceiptPaymentType() === 'INSTALLMENT' && $('#doc-installment-count').value ? Number($('#doc-installment-count').value) : null,
      payment_received_date: $('#doc-type').value === 'RC' ? ($('#doc-payment-received-date').value || $('#doc-date').value) : null,
      withholding_certificate_number: $('#doc-type').value === 'RC' ? $('#doc-withholding-certificate-number').value : null,
      withholding_certificate_date: $('#doc-type').value === 'RC' ? ($('#doc-withholding-certificate-date').value || null) : null,
      show_signature: $('#doc-show-signature').checked,
      items: collectDocumentItems()
    };
    if (!state.editingDocumentId) payload.source_document_ids = sourceIds;

    const editingId = state.editingDocumentId;
    const metadataOnly = state.editingMetadataOnly;
    const result = metadataOnly
      ? await request(`/documents/${editingId}/metadata`, { method:'PATCH', body:JSON.stringify({
          document_date: payload.document_date,
          due_date: payload.due_date,
          remarks: payload.remarks,
          payment_terms: payload.payment_terms,
          quotation_validity_days: payload.quotation_validity_days,
          show_signature: payload.show_signature,
          recalculate_due_date: $('#doc-recalculate-due').checked,
          receipt_withholding_enabled: payload.receipt_withholding_enabled,
          receipt_withholding_rate: payload.receipt_withholding_rate,
          receipt_withholding_amount: payload.receipt_withholding_amount,
          receipt_transfer_fee: payload.receipt_transfer_fee,
          receipt_payment_type: payload.receipt_payment_type,
          receipt_payment_method: payload.receipt_payment_method,
          installment_number: payload.installment_number,
          installment_count: payload.installment_count,
          payment_received_date: payload.payment_received_date,
          withholding_certificate_number: payload.withholding_certificate_number,
          withholding_certificate_date: payload.withholding_certificate_date
        }) })
      : await request(editingId ? `/documents/${editingId}` : '/documents', {
          method: editingId ? 'PUT' : 'POST',
          body: JSON.stringify(payload)
        });
    closeDocumentModal({ force: true });
    showToast(editingId ? `แก้ไข ${result.data.document_number} สำเร็จ` : `สร้าง ${result.data.document_number} สำเร็จ`);
    // A newly typed line is saved to the catalog by the backend. Refresh the
    // local suggestion cache now so the next document can use it immediately
    // without requiring a full page reload or opening the products screen.
    const refreshSuggestions = editingId ? Promise.resolve() : refreshProductSuggestions().catch(() => undefined);
    if (editingId) {
      // The save response is authoritative. Refresh secondary screens in the
      // background so a small metadata change does not keep the user waiting
      // or replace the current table with a loading placeholder.
      void Promise.allSettled([
        loadDashboard(),
        loadDocuments({ preserveTable: true }),
        refreshSuggestions
      ]);
    } else {
      await Promise.all([loadDashboard(), loadDocuments(), refreshSuggestions]);
    }
    if (!editingId && confirm('สร้างเอกสารสำเร็จ ต้องการเปิดหน้าพิมพ์หรือไม่?')) {
      window.open(`./print.html?id=${result.data.id}`, '_blank', 'noopener');
    }
  } catch (error) {
    const detail = error.details?.length ? `: ${error.details.map((item) => item.message).join(', ')}` : '';
    showDocumentFormError(`${error.message}${detail}`);
  } finally {
    setBusy(button, false);
    button.disabled = false;
    button.innerHTML = '<i data-lucide="save"></i> ' + (state.editingDocumentId ? 'ยืนยันการแก้ไข' : 'ยืนยันและบันทึก');
    refreshIcons();
  }
});

// Stepper Click Handlers (allow clicking step 1, 2, 3)
$$('#document-wizard-steps [data-wizard-indicator]').forEach((indicator) => {
  indicator.style.cursor = 'pointer';
  indicator.addEventListener('click', () => {
    const targetStep = Number(indicator.dataset.wizardIndicator);
    if (targetStep === state.documentWizardStep) return;
    if (targetStep > state.documentWizardStep) {
      const error = validateWizardStep(state.documentWizardStep);
      if (error) return showDocumentFormError(error);
      if (targetStep === 3 && state.documentWizardStep < 2) {
        const error2 = validateWizardStep(2);
        if (error2) return showDocumentFormError(error2);
      }
    }
    if (targetStep === 3) renderDocumentReview();
    setWizardStep(targetStep);
  });
});

// Keyboard shortcut: Ctrl + Enter / Cmd + Enter
$('#document-modal').addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
    event.preventDefault();
    if (state.documentWizardStep < 3) {
      $('#wizard-next')?.click();
    } else {
      $('#save-document')?.click();
    }
  }
});

// Quick percentage buttons for receipt payment amount
$$('#quick-payment-buttons .quick-amount-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const pct = Number(btn.dataset.pct) || 100;
    const balance = receiptSourceBalance();
    let baseAmount = 0;
    if (balance && balance.remaining > 0) {
      baseAmount = balance.remaining;
    } else {
      baseAmount = selectedSourceTotal() || collectDocumentItems().reduce((s, it) => s + (Number(it.line_total) || 0), 0);
    }
    if (baseAmount > 0) {
      const targetAmount = Math.round((baseAmount * (pct / 100)) * 100) / 100;
      $('#doc-receipt-payment-amount').value = targetAmount.toFixed(2);
      if (pct === 100) {
        setReceiptPaymentType('FULL', { syncAmount: false });
      } else {
        setReceiptPaymentType('PARTIAL', { syncAmount: false });
      }
      updateReceiptBalanceFromSelection();
      updateDocumentPreview();
    }
  });
});

// Direct document toggle button
$('#source-documents-clear')?.addEventListener('click', () => {
  $$('#source-documents-list input:checked').forEach((input) => { input.checked = false; });
  $('#source-direct-banner')?.classList.remove('hidden');
  updateSourceDrivenItems();
  updateReceiptBalanceFromSelection();
  updateDocumentPreview();
  showToast('เลือกสร้างเอกสารโดยตรง (สามารถเพิ่มรายการในขั้นตอนถัดไป)', 'info');
});


function csvEscape(value) {
  const text = value == null ? '' : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

function downloadCsv(filename, rows) {
  const csv = rows.map((row) => row.map(csvEscape).join(',')).join('\n');
  const blob = new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function reportDateRange() {
  const end = $('#report-end-date')?.value || today();
  const start = $('#report-start-date')?.value || `${end.slice(0, 7)}-01`;
  $('#report-start-date').value = start;
  $('#report-end-date').value = end;
  return { start, end };
}

function renderRows(tbodyId, colspan, rows, emptyTitle, mapper) {
  const tbody = document.getElementById(tbodyId);
  if (!tbody) return;
  tbody.innerHTML = rows.length ? rows.map(mapper).join('') : tableEmpty(colspan, 'inbox', emptyTitle, 'ลองเปลี่ยนช่วงวันที่หรือสร้างข้อมูลก่อน');
}

function renderAdvancedReport(data) {
  state.advancedReportData = data;
  state.reportChartData = data;
  const summary = data.summary || {};
  $('#report-range-label').textContent = `${dateThai(data.range.start_date)} - ${dateThai(data.range.end_date)}`;
  $('#advanced-gross-total').textContent = money(Number(summary.product_total || 0) + Number(summary.service_total || 0) + Number(summary.other_total || 0));
  $('#advanced-received-total').textContent = money(summary.received_total || 0);
  $('#advanced-withholding-total').textContent = money(summary.withholding_total || 0);
  $('#advanced-cancelled-total').textContent = money(summary.cancelled_total || 0);

  renderRows('advanced-revenue-table', 5, data.revenue || [], 'ไม่มีรายได้ในช่วงนี้', (row) => `<tr><td>${dateThai(row.date)}</td><td>${money(row.product_total)}</td><td>${money(row.service_total)}</td><td>${money(row.other_total)}</td><td>${money(row.received_total)}</td></tr>`);
  renderRows('advanced-top-customers-table', 4, data.top_customers || [], 'ไม่มีข้อมูลลูกค้าในช่วงนี้', (row) => `<tr><td>${escapeHtml(row.customer_name)}</td><td>${row.document_count}</td><td>${money(row.gross_total)}</td><td>${money(row.received_total)}</td></tr>`);
  renderRows('advanced-receivables-table', 5, data.receivables || [], 'ไม่มีลูกหนี้ค้างรับ', (row) => `<tr><td>${escapeHtml(row.document_number)}</td><td>${escapeHtml(row.customer_name)}</td><td>${dateThai(row.due_date || row.document_date)}</td><td>${row.overdue_days || 0} วัน</td><td>${money(row.grand_total)}</td></tr>`);
  renderRows('advanced-withholding-table', 5, data.withholding_tax || [], 'ไม่มีรายการภาษีหัก ณ ที่จ่าย', (row) => `<tr><td>${escapeHtml(row.document_number)}</td><td>${escapeHtml(row.customer_name)}</td><td>${money(row.withholding_base)}</td><td>${Number(row.withholding_rate || 0)}%</td><td>${money(row.withholding_amount)}</td></tr>`);
  renderRows('advanced-transfer-table', 4, data.transfer_fees || [], 'ไม่มีค่าธรรมเนียมโอน', (row) => `<tr><td>${escapeHtml(row.document_number)}</td><td>${escapeHtml(row.customer_name)}</td><td>${money(row.transfer_fee)}</td><td>${money(row.net_total)}</td></tr>`);
  renderRows('advanced-cancelled-table', 5, data.cancelled_documents || [], 'ไม่มีเอกสารยกเลิกในช่วงนี้', (row) => `<tr><td>${escapeHtml(row.document_number)}</td><td>${escapeHtml(row.customer_name)}</td><td>${money(row.grand_total)}</td><td>${escapeHtml(row.cancelled_by_name || 'ระบบ')}</td><td>${escapeHtml(row.cancellation_reason || 'ไม่ระบุ')}</td></tr>`);

  const theme = chartTheme();
  const palette = chartPalette();
  const revenueLabels = (data.revenue || []).map((row) => dateThai(row.date));
  const revenueValues = (data.revenue || []).map((row) => Number(row.received_total || 0));
  createChart('advanced-revenue-chart', {
    type: 'bar',
    data: {
      labels: revenueLabels,
      datasets: [{
        label: 'ยอดรับสุทธิ',
        data: revenueValues,
        borderRadius: 8,
        backgroundColor: palette.green,
        hoverBackgroundColor: palette.teal,
        borderColor: palette.green,
        borderWidth: 1,
        maxBarThickness: 42
      }]
    },
    options: baseChartOptions({ showLegend: false })
  }, revenueValues.some((value) => value > 0));

  const salesLabels = (data.sales_by_type || []).map((row) => ITEM_TYPE_LABELS[row.item_type] || row.item_type || 'อื่น ๆ');
  const salesValues = (data.sales_by_type || []).map((row) => Number(row.total_sales || 0));
  createChart('advanced-sales-type-chart', {
    type: 'doughnut',
    data: {
      labels: salesLabels,
      datasets: [{
        data: salesValues,
        backgroundColor: [palette.purple, palette.blue, palette.orange, palette.teal, palette.amber],
        hoverBackgroundColor: [palette.purpleSoft, palette.blueSoft, palette.orangeSoft, palette.tealSoft, palette.amberSoft],
        borderColor: theme.surface,
        borderWidth: 2,
        hoverOffset: 10
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '58%',
      plugins: {
        legend: { position: 'top', labels: { color: theme.text, usePointStyle: true, padding: 14 } },
        tooltip: { callbacks: { label: (context) => `${context.label}: ${money(context.raw)}` } }
      }
    }
  }, salesValues.some((value) => value > 0));

  const agingLabels = (data.aging || []).map((row) => row.bucket);
  const agingValues = (data.aging || []).map((row) => Number(row.total || 0));
  createChart('advanced-aging-chart', {
    type: 'bar',
    data: {
      labels: agingLabels,
      datasets: [{
        label: 'ยอดค้างรับ',
        data: agingValues,
        borderRadius: 8,
        backgroundColor: [palette.blue, palette.amber, palette.orange, palette.red],
        borderWidth: 1,
        maxBarThickness: 44
      }]
    },
    options: baseChartOptions({ showLegend: false })
  }, agingValues.some((value) => value > 0));
  refreshIcons();
}

async function loadReport() {
  const { start, end } = reportDateRange();
  ['advanced-revenue-table','advanced-top-customers-table','advanced-receivables-table','advanced-withholding-table','advanced-transfer-table','advanced-cancelled-table'].forEach((id) => {
    const tbody = document.getElementById(id);
    if (tbody) tbody.innerHTML = tableLoading(Number(tbody.closest('table')?.querySelectorAll('thead th').length || 5), 'กำลังโหลดรายงาน...');
  });
  const result = await request(`/reports/advanced?start_date=${encodeURIComponent(start)}&end_date=${encodeURIComponent(end)}`);
  renderAdvancedReport(result.data);
}

function exportAdvancedReportCsv() {
  const data = state.advancedReportData;
  if (!data) return showToast('กรุณาโหลดรายงานก่อน Export', 'warning');
  const rows = [
    ['Section','Field 1','Field 2','Field 3','Field 4','Field 5'],
    ...((data.revenue || []).map((r) => ['Revenue', r.date, r.product_total, r.service_total, r.other_total, r.received_total])),
    ...((data.receivables || []).map((r) => ['Receivable', r.document_number, r.customer_name, r.due_date || r.document_date, r.overdue_days, r.grand_total])),
    ...((data.withholding_tax || []).map((r) => ['Withholding', r.document_number, r.customer_name, r.withholding_base, r.withholding_rate, r.withholding_amount])),
    ...((data.top_customers || []).map((r) => ['Top Customer', r.customer_name, r.document_count, r.gross_total, r.received_total, ''])),
    ...((data.sales_by_type || []).map((r) => ['Sales by Type', r.item_type, r.item_count, r.total_sales, '', ''])),
    ...((data.cancelled_documents || []).map((r) => ['Cancelled', r.document_number, r.customer_name, r.grand_total, r.cancelled_by_name || '', r.cancellation_reason || '']))
  ];
  downloadCsv(`tong-billing-report-${data.range.start_date}-to-${data.range.end_date}.csv`, rows);
  showToast('Export CSV รายงานสำเร็จ');
}

function renderAuditFilters(filters = {}) {
  const actionSelect = $('#audit-action-filter');
  const entitySelect = $('#audit-entity-filter');
  if (actionSelect && actionSelect.options.length <= 1) {
    actionSelect.innerHTML = '<option value="">ทุก Action</option>' + (filters.actions || []).map((action) => `<option value="${escapeHtml(action)}">${escapeHtml(action)}</option>`).join('');
  }
  if (entitySelect && entitySelect.options.length <= 1) {
    entitySelect.innerHTML = '<option value="">ทุก Entity</option>' + (filters.entity_types || []).map((type) => `<option value="${escapeHtml(type)}">${escapeHtml(type)}</option>`).join('');
  }
}

function auditQueryParams() {
  const params = new URLSearchParams();
  const start = $('#audit-start-date')?.value;
  const end = $('#audit-end-date')?.value;
  const action = $('#audit-action-filter')?.value;
  const entity = $('#audit-entity-filter')?.value;
  const search = $('#audit-search')?.value;
  if (start) params.set('start_date', start);
  if (end) params.set('end_date', end);
  if (action) params.set('action', action);
  if (entity) params.set('entity_type', entity);
  if (search) params.set('search', search);
  return params;
}

function parseAuditDetails(details) {
  if (!details) return {};
  if (typeof details === 'object') return details;
  try { return JSON.parse(details); } catch { return { message: String(details) }; }
}

function formatAuditAmount(value) {
  if (value == null || value === '') return '';
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return String(value);
  return money(numeric);
}

function formatAuditAction(action) {
  const map = {
    CREATE: 'สร้าง',
    UPDATE: 'แก้ไข',
    UPDATE_STATUS: 'เปลี่ยนสถานะ',
    CANCEL: 'ยกเลิก',
    SOFT_DELETE: 'ย้ายเข้าถังขยะ',
    RESTORE: 'กู้คืน',
    LOGIN_SUCCESS: 'เข้าสู่ระบบสำเร็จ',
    LOGIN_FAILED: 'เข้าสู่ระบบไม่สำเร็จ'
  };
  return map[action] || action || '-';
}

function formatAuditEntity(entityType) {
  const map = {
    document: 'เอกสาร',
    customer: 'ลูกค้า',
    product: 'สินค้า/บริการ',
    user: 'ผู้ใช้',
    auth: 'การเข้าสู่ระบบ',
    setting: 'ตั้งค่า'
  };
  return map[entityType] || entityType || '-';
}

function documentLabelFromAuditType(type) {
  return DOC_LABELS[type] || type || 'เอกสาร';
}

function auditDetailSummary(row) {
  const details = parseAuditDetails(row.details);
  const action = row.action;
  const entity = row.entity_type;

  if (entity === 'document') {
    const typeLabel = documentLabelFromAuditType(details.type || details.document_type);
    const number = details.number || details.document_number || '';
    if (action === 'CREATE') {
      const total = formatAuditAmount(details.grandTotal ?? details.grand_total);
      return `สร้าง${typeLabel}${number ? ` ${number}` : ''}${total ? ` ยอดรวม ${total}` : ''}`;
    }
    if (action === 'UPDATE_STATUS') {
      const from = documentStatusLabel(details.from);
      const to = documentStatusLabel(details.to);
      return `เปลี่ยนสถานะเอกสาร${number ? ` ${number}` : ''} จาก ${from} เป็น ${to}`;
    }
    if (action === 'CANCEL') return `ยกเลิกเอกสาร${number ? ` ${number}` : ''}${details.reason ? ` เหตุผล: ${details.reason}` : ''}`;
    if (action === 'RESTORE') return `กู้คืนเอกสาร${number ? ` ${number}` : ''}`;
    if (action === 'SOFT_DELETE') return `ย้ายเอกสาร${number ? ` ${number}` : ''} เข้าถังขยะ`;
    if (action === 'UPDATE') return `แก้ไขเอกสาร${number ? ` ${number}` : ''}`;
  }

  if (entity === 'customer') {
    const name = details.name || details.customer_name || '';
    const code = details.code || details.customer_code || '';
    if (action === 'CREATE') return `สร้างลูกค้า${code ? ` ${code}` : ''}${name ? ` - ${name}` : ''}`;
    if (action === 'UPDATE') return `แก้ไขลูกค้า${code ? ` ${code}` : ''}${name ? ` - ${name}` : ''}`;
    if (action === 'RESTORE') return `กู้คืนลูกค้า${name ? ` ${name}` : ''}`;
    if (action === 'SOFT_DELETE' || action === 'DEACTIVATE') return `ปิดใช้งานลูกค้า${name ? ` ${name}` : ''}`;
  }

  if (entity === 'product') {
    const name = details.name || details.product_name || '';
    const sku = details.sku || '';
    if (action === 'CREATE') return `เพิ่มสินค้า/บริการ${sku ? ` ${sku}` : ''}${name ? ` - ${name}` : ''}`;
    if (action === 'UPDATE') return `แก้ไขสินค้า/บริการ${sku ? ` ${sku}` : ''}${name ? ` - ${name}` : ''}`;
    if (action === 'RESTORE') return `กู้คืนสินค้า/บริการ${name ? ` ${name}` : ''}`;
    if (action === 'SOFT_DELETE' || action === 'DEACTIVATE') return `ปิดใช้งานสินค้า/บริการ${name ? ` ${name}` : ''}`;
  }

  if (entity === 'auth') {
    const email = details.email || '';
    const ip = details.ip ? ` จาก IP ${details.ip}` : '';
    if (String(action).includes('SUCCESS')) return `เข้าสู่ระบบสำเร็จ${email ? ` (${email})` : ''}${ip}`;
    if (String(action).includes('FAILED')) return `เข้าสู่ระบบไม่สำเร็จ${email ? ` (${email})` : ''}${ip}`;
  }

  if (details.message) return details.message;
  return `${formatAuditAction(action)} ${formatAuditEntity(entity)}`;
}

function auditDetailMeta(row) {
  const details = parseAuditDetails(row.details);
  const chips = [];
  if (details.type || details.document_type) chips.push(documentLabelFromAuditType(details.type || details.document_type));
  if (details.number || details.document_number) chips.push(details.number || details.document_number);
  if (details.grandTotal || details.grand_total) chips.push(formatAuditAmount(details.grandTotal ?? details.grand_total));
  if (details.from || details.to) chips.push(`${documentStatusLabel(details.from)} → ${documentStatusLabel(details.to)}`);
  return chips.filter(Boolean).map((chip) => `<span>${escapeHtml(chip)}</span>`).join('');
}

function renderAuditLogs(rows, meta) {
  state.auditRows = rows;
  $('#audit-count').textContent = `${meta?.total || rows.length} รายการ`;
  $('#audit-table').innerHTML = rows.length ? rows.map((row) => `
    <tr>
      <td>${dateTimeThai(row.created_at)}</td>
      <td>${escapeHtml(row.user_name || 'ระบบ')}</td>
      <td><span class="status-badge status-info">${escapeHtml(formatAuditAction(row.action))}</span></td>
      <td>${escapeHtml(formatAuditEntity(row.entity_type))}</td>
      <td>${escapeHtml(row.entity_id || '-')}</td>
      <td>
        <div class="audit-detail-preview">
          <strong>${escapeHtml(auditDetailSummary(row))}</strong>
          <div class="audit-detail-chips">${auditDetailMeta(row)}</div>
          <details>
            <summary>ดูข้อมูลดิบ</summary>
            <code class="json-preview">${escapeHtml(JSON.stringify(parseAuditDetails(row.details)))}</code>
          </details>
        </div>
      </td>
    </tr>`).join('') : tableEmpty(6, 'history', 'ไม่พบ Audit Log', 'ลองเปลี่ยนตัวกรองหรือช่วงวันที่');
  refreshIcons();
}

async function loadAuditLogs() {
  const table = $('#audit-table');
  if (table) table.innerHTML = tableLoading(6, 'กำลังโหลด Audit Log...');
  const result = await request(`/audit?${auditQueryParams().toString()}`);
  renderAuditFilters(result.filters);
  renderAuditLogs(result.data || [], result.meta || {});
}

async function exportAuditCsv() {
  const result = await request(`/audit/export?${auditQueryParams().toString()}`);
  const rows = [
    ['created_at','user','action','entity_type','entity_id','details'],
    ...(result.data || []).map((row) => [row.created_at, row.user_name || 'ระบบ', row.action, row.entity_type, row.entity_id || '', JSON.stringify(row.details || {})])
  ];
  downloadCsv(`tong-billing-audit-${today()}.csv`, rows);
  showToast('Export Audit CSV สำเร็จ');
}

window.addEventListener('tong:session-expired', (event) => {
  const message = event.detail?.message || 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่';
  showToast(message, 'warning');
  setTimeout(() => location.replace('./index.html'), 1200);
});

$('#load-report')?.addEventListener('click', (event) => runWithBusy(event.currentTarget, () => loadReport().catch(showGlobalError), 'กำลังโหลดรายงาน...'));
$('#export-report-csv')?.addEventListener('click', exportAdvancedReportCsv);
$('#print-report')?.addEventListener('click', () => { document.body.classList.add('print-mode-report'); window.print(); });
$('#load-audit')?.addEventListener('click', (event) => runWithBusy(event.currentTarget, () => loadAuditLogs().catch(showGlobalError), 'กำลังโหลด Audit...'));
$('#export-audit-csv')?.addEventListener('click', () => exportAuditCsv().catch(showGlobalError));
window.addEventListener('afterprint', () => document.body.classList.remove('print-mode-report'));


function renderNumberingSettings(config) {
  const types = ['QT','IN','BN','RC','DO'];
  $('#numbering-settings').innerHTML = types.map((type) => {
    const c = config[type] || { prefix:type,digits:3,period:'BYYMM',separator:'-' };
    return `<div class="numbering-row" data-numbering-type="${type}"><strong>${type}</strong><label>Prefix<input class="num-prefix" value="${escapeHtml(c.prefix)}"></label><label>หลัก<input class="num-digits" type="number" min="1" max="8" value="${c.digits}"></label><label>รอบเลข<select class="num-period"><option value="BYYMM">ปี พ.ศ.+เดือน</option><option value="BYY">ปี พ.ศ.</option><option value="MMBYY">เดือน+ปี พ.ศ.</option><option value="NONE">ต่อเนื่อง</option></select></label><label>คั่น<input class="num-separator" value="${escapeHtml(c.separator ?? '-')}"></label></div>`;
  }).join('');
  $$('[data-numbering-type]').forEach((row) => { $('.num-period', row).value = config[row.dataset.numberingType]?.period || 'BYYMM'; });
}

async function loadSettings() {
  const result = await request('/settings');
  state.settings = result.data;
  const s = result.data;
  $('#setting-shop-th').value = s.shop_name_th || '';
  $('#setting-shop-en').value = s.shop_name_en || '';
  $('#setting-owner').value = s.shop_owner || '';
  $('#setting-address').value = s.shop_address || '';
  $('#setting-tax-id').value = s.shop_tax_id || '';
  $('#setting-phone').value = s.shop_phone || '';
  $('#setting-email').value = s.shop_email || '';
  $('#setting-scb').value = s.scb_bank_details || '';
  $('#setting-ktb').value = s.ktb_bank_details || '';
  setStoredImageState('logo', s.logo_url || '');
  setStoredImageState('signature', s.saved_signature_url || '');
  $('#feature-realtime').checked = Boolean(s.feature_flags?.realtime);
  $('#feature-auto-backup').checked = Boolean(s.feature_flags?.automatic_backup);
  $('#feature-email').checked = Boolean(s.feature_flags?.email_notifications);
  renderNumberingSettings(s.numbering_config || {});
  applyBrand();
  updateSignatureOptionAvailability();
}

function collectNumberingConfig() {
  const config = {};
  $$('[data-numbering-type]').forEach((row) => {
    config[row.dataset.numberingType] = {
      prefix: $('.num-prefix', row).value,
      digits: Number($('.num-digits', row).value),
      period: $('.num-period', row).value,
      separator: $('.num-separator', row).value
    };
  });
  return config;
}

$('#setting-logo-file').addEventListener('change', (event) => handleImageFileChange('logo', event));
$('#setting-signature-file').addEventListener('change', (event) => handleImageFileChange('signature', event));
$('#remove-logo-button').addEventListener('click', () => removeStoredImage('logo'));
$('#remove-signature-button').addEventListener('click', () => removeStoredImage('signature'));

$('#settings-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.submitter;
  setBusy(button, true);
  try {
    const logoSource = await uploadSelectedImage('logo');
    const signatureSource = await uploadSelectedImage('signature');

    const result = await request('/settings', { method:'PUT', body:JSON.stringify({
      shop_name_th: $('#setting-shop-th').value,
      shop_name_en: $('#setting-shop-en').value,
      shop_owner: $('#setting-owner').value,
      shop_address: $('#setting-address').value,
      shop_tax_id: $('#setting-tax-id').value,
      shop_phone: $('#setting-phone').value,
      shop_email: $('#setting-email').value,
      scb_bank_details: $('#setting-scb').value,
      ktb_bank_details: $('#setting-ktb').value,
      logo_url: logoSource,
      saved_signature_url: signatureSource,
      numbering_config: collectNumberingConfig(),
      feature_flags: {
        realtime: $('#feature-realtime').checked,
        automatic_backup: $('#feature-auto-backup').checked,
        email_notifications: $('#feature-email').checked
      }
    }) });
    state.settings = result.data;
    applyBrand();
    showToast('บันทึกการตั้งค่าแล้ว');
  } catch (error) { showGlobalError(error); }
  finally { setBusy(button, false); }
});

async function loadUsers() {
  if (state.user.role !== 'admin') return;
  const result = await request('/users');
  $('#users-table').innerHTML = result.data.length
    ? result.data.map((u) => `<tr>
        <td>${escapeHtml(u.name)}</td>
        <td>${escapeHtml(u.email)}</td>
        <td>${ROLE_LABELS[u.role]}</td>
        <td>${u.active ? '<span class="status-badge status-PAID">ใช้งาน</span>' : '<span class="status-badge status-CANCELLED">ปิด</span>'}</td>
        <td><div class="table-actions">${u.active ? actionIcon({ icon:'key-round', title:'ตั้งรหัสผ่านใหม่', data:{'user-reset':u.id}, className:'action-edit' }) : ''}</div></td>
      </tr>`).join('')
    : tableEmpty(5, 'user-round-plus', 'ยังไม่มีผู้ใช้งาน', 'เพิ่มผู้ใช้เพื่อเริ่มกำหนดสิทธิ์ในระบบ');

  $$('[data-user-reset]').forEach((button) => button.addEventListener('click', async () => {
    const user = result.data.find((item) => String(item.id) === button.dataset.userReset);
    const password = prompt(`ตั้งรหัสผ่านใหม่สำหรับ ${user?.name || 'ผู้ใช้'}\nอย่างน้อย 8 ตัว มี A-Z, a-z, ตัวเลข และอักขระพิเศษ`);
    if (password == null) return;
    const validationMessage = validatePassword(password);
    if (validationMessage) {
      alert(validationMessage);
      return;
    }
    if (!confirm(`ยืนยันตั้งรหัสผ่านใหม่ให้ ${user?.email || 'ผู้ใช้นี้'}?`)) return;
    try {
      await request(`/users/${button.dataset.userReset}/password`, {
        method: 'PATCH',
        body: JSON.stringify({ password })
      });
      showToast('ตั้งรหัสผ่านใหม่แล้ว');
    } catch (error) {
      showGlobalError(error);
    }
  }));
  refreshIcons();
}
$('#new-user-password').addEventListener('input', (event) => {
  renderPasswordRequirements(event.currentTarget.value);
  $('#password-error').classList.add('hidden');
});

$('#user-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.submitter;
  const password = $('#new-user-password').value;
  const passwordMessage = validatePassword(password);
  const passwordError = $('#password-error');
  renderPasswordRequirements(password, Boolean(passwordMessage));
  if (passwordMessage) {
    passwordError.textContent = passwordMessage;
    passwordError.classList.remove('hidden');
    $('#new-user-password').focus();
    return;
  }
  passwordError.classList.add('hidden');
  setBusy(button, true);
  try {
    await request('/users', { method:'POST', body:JSON.stringify({
      name: $('#new-user-name').value,
      email: $('#new-user-email').value,
      password,
      role: $('#new-user-role').value
    }) });
    event.currentTarget.reset();
    renderPasswordRequirements('');
    await loadUsers();
    showToast('เพิ่มผู้ใช้งานแล้ว');
  } catch (error) {
    const passwordDetail = error.details?.find((detail) => detail.path === 'password');
    if (passwordDetail) {
      passwordError.textContent = passwordDetail.message;
      passwordError.classList.remove('hidden');
      renderPasswordRequirements(password, true);
    } else {
      showGlobalError(error);
    }
  } finally { setBusy(button, false); }
});

$('#backup-button').addEventListener('click', async () => {
  await switchView('settings');
  setTimeout(() => {
    const panel = document.getElementById('backup-restore-panel');
    if (panel) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, 100);
});

function downloadJsonBlob(filename, payload) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const SCOPE_LABELS = { all: 'ทั้งหมด', documents: 'เอกสาร', customers: 'ลูกค้า' };
const TABLE_LABELS = {
  customers: 'ลูกค้า', products: 'สินค้า/บริการ', settings: 'ตั้งค่าร้าน',
  documents: 'เอกสาร', document_items: 'รายการเอกสาร', document_relations: 'ความสัมพันธ์เอกสาร',
  document_signatures: 'ลายเซ็น', document_counters: 'ตัวนับเลขเอกสาร', audit_logs: 'ประวัติการใช้งาน'
};

async function handleBackupExport(scope, button) {
  if (isBusy(button)) return;
  setBusy(button, true, 'กำลังสำรอง...');
  try {
    const response = await fetch(`${API_BASE_URL}/backup/export?scope=${scope}`, { headers: { Authorization: `Bearer ${getToken()}` } });
    if (!response.ok) throw new Error('สำรองข้อมูลไม่สำเร็จ');
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tong-billing-backup-${scope}-${today()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`ดาวน์โหลดข้อมูลสำรอง (${SCOPE_LABELS[scope]}) แล้ว`);
  } catch (error) { showGlobalError(error); }
  finally { setBusy(button, false); }
}

$$('[data-backup-scope]').forEach((btn) => btn.addEventListener('click', () => handleBackupExport(btn.dataset.backupScope, btn)));

// ── Restore: file upload, preview, confirm ──
let pendingRestoreFile = null;

const restoreDropZone = $('#restore-drop-zone');
const restoreFileInput = $('#restore-file-input');
const restorePreview = $('#restore-preview');
const restorePreviewTitle = $('#restore-preview-title');
const restorePreviewBody = $('#restore-preview-body');
const restorePreviewClear = $('#restore-preview-clear');
const restoreConfirmBtn = $('#restore-confirm-button');

function clearRestorePreview() {
  pendingRestoreFile = null;
  restorePreview.classList.add('hidden');
  restorePreviewBody.innerHTML = '';
  restoreFileInput.value = '';
  restoreDropZone.style.display = '';
}

function renderRestorePreview(parsed) {
  const scope = parsed.scope || 'all';
  const exportedAt = parsed.exported_at ? new Date(parsed.exported_at).toLocaleString('th-TH') : 'ไม่ทราบ';
  restorePreviewTitle.textContent = `ไฟล์ Backup — ${SCOPE_LABELS[scope] || scope} (${exportedAt})`;
  restorePreviewBody.innerHTML = '';
  const tables = parsed.data ? Object.keys(parsed.data) : [];
  if (!tables.length) {
    restorePreviewBody.innerHTML = '<p style="color:var(--muted);font-size:13px">ไม่พบข้อมูลในไฟล์</p>';
    return;
  }
  for (const table of tables) {
    const count = Array.isArray(parsed.data[table]) ? parsed.data[table].length : 0;
    const row = document.createElement('div');
    row.className = 'restore-preview-row';
    row.innerHTML = `<span class="table-name">${TABLE_LABELS[table] || table}</span><span class="row-count">${count.toLocaleString()} รายการ</span>`;
    restorePreviewBody.appendChild(row);
  }
  restoreDropZone.style.display = 'none';
  restorePreview.classList.remove('hidden');
  if (typeof lucide !== 'undefined') lucide.createIcons();
}

async function handleRestoreFile(file) {
  if (!file || !file.name.endsWith('.json')) {
    showToast('กรุณาเลือกไฟล์ .json', 'warning');
    return;
  }
  if (file.size > 20 * 1024 * 1024) {
    showToast('ไฟล์ใหญ่เกิน 20MB', 'warning');
    return;
  }
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    if (!parsed || !parsed.data || typeof parsed.data !== 'object') {
      showToast('รูปแบบไฟล์ backup ไม่ถูกต้อง', 'warning');
      return;
    }
    pendingRestoreFile = file;
    renderRestorePreview(parsed);
  } catch {
    showToast('ไม่สามารถอ่านไฟล์ได้ กรุณาตรวจสอบว่าเป็น JSON ที่ถูกต้อง', 'warning');
  }
}

restoreFileInput.addEventListener('change', (e) => {
  if (e.target.files[0]) handleRestoreFile(e.target.files[0]);
});

restoreDropZone.addEventListener('dragover', (e) => { e.preventDefault(); restoreDropZone.classList.add('drag-over'); });
restoreDropZone.addEventListener('dragleave', () => restoreDropZone.classList.remove('drag-over'));
restoreDropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  restoreDropZone.classList.remove('drag-over');
  const file = e.dataTransfer?.files[0];
  if (file) handleRestoreFile(file);
});

restorePreviewClear.addEventListener('click', clearRestorePreview);

restoreConfirmBtn.addEventListener('click', async () => {
  if (!pendingRestoreFile) { showToast('กรุณาเลือกไฟล์ backup ก่อน', 'warning'); return; }
  if (!confirm('ยืนยันกู้คืนข้อมูลจากไฟล์ backup นี้? ข้อมูลเดิมจะถูกแทนที่')) return;
  if (isBusy(restoreConfirmBtn)) return;
  setBusy(restoreConfirmBtn, true, 'กำลังกู้คืน...');
  try {
    const formData = new FormData();
    formData.append('backup', pendingRestoreFile);
    const response = await fetch(`${API_BASE_URL}/backup/restore`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${getToken()}` },
      body: formData
    });
    if (!response.ok) {
      const errData = await response.json().catch(() => null);
      throw new Error(errData?.error?.message || `HTTP ${response.status}`);
    }
    const result = await response.json();
    const scope = result.data?.scope || 'all';
    clearRestorePreview();
    showToast(`กู้คืนข้อมูล (${SCOPE_LABELS[scope] || scope}) สำเร็จแล้ว`);
    await Promise.allSettled([loadDashboard(), loadDocuments(), loadCustomers(), loadProducts(), loadAuditLogs()]);
  } catch (error) { showGlobalError(error); }
  finally { setBusy(restoreConfirmBtn, false); }
});


function resetModeLabel(mode) {
  return {
    documents_only: 'เคลียร์เฉพาะเอกสารทั้งหมด',
    documents_audit: 'เคลียร์เอกสาร + Audit Log',
    business_data: 'เคลียร์เอกสาร + ลูกค้า + สินค้า/บริการ + Audit Log'
  }[mode] || mode;
}

async function handleAdminReset(event) {
  event.preventDefault();
  const button = event.submitter;
  if (isBusy(button)) return;

  const mode = $('#admin-reset-mode').value;
  const confirmation = $('#admin-reset-confirmation').value.trim();
  const reason = $('#admin-reset-reason').value.trim();

  if (confirmation !== 'RESET') {
    showToast('กรุณาพิมพ์ RESET เพื่อยืนยัน', 'warning');
    $('#admin-reset-confirmation').focus();
    return;
  }

  const message = `ยืนยัน${resetModeLabel(mode)}หรือไม่? ระบบจะดาวน์โหลด Backup ก่อนล้าง และไม่สามารถย้อนกลับได้จากหน้าจอนี้`;
  if (!confirm(message)) return;
  if (!confirm('ยืนยันอีกครั้ง: คุณกำลังเคลียร์ข้อมูลในฐานข้อมูลจริง ใช่หรือไม่?')) return;

  setBusy(button, true, 'กำลังเคลียร์ข้อมูล...');
  try {
    const result = await request('/backup/reset', {
      method: 'POST',
      body: JSON.stringify({ mode, confirmation, reason })
    });
    const payload = result.data;
    if (payload?.backup) {
      downloadJsonBlob(`tong-billing-before-reset-${mode}-${today()}.json`, payload.backup);
    }
    $('#admin-reset-confirmation').value = '';
    $('#admin-reset-reason').value = '';
    showToast('เคลียร์ข้อมูลระบบสำเร็จ และดาวน์โหลด Backup แล้ว');
    await Promise.allSettled([loadDashboard(), loadDocuments(), loadCustomers(), loadProducts(), loadAuditLogs()]);
  } catch (error) {
    showGlobalError(error);
  } finally {
    setBusy(button, false);
  }
}

$('#admin-reset-form')?.addEventListener('submit', handleAdminReset);

$$('[data-view]').forEach((button) => button.addEventListener('click', () => switchView(button.dataset.view)));
$('#document-filter-button').addEventListener('click', () => loadDocuments().catch(showGlobalError));

$('#trash-toggle').addEventListener('click', async () => {
  state.documentsTrashMode = !state.documentsTrashMode;
  $('#document-status-filter').value = '';
  try { await loadDocuments(); } catch (error) { showGlobalError(error); }
});
$('#dashboard-period').addEventListener('change', () => loadDashboard().catch(showGlobalError));
window.addEventListener('themechange', () => {
  if (state.dashboardAnalytics) renderDashboardCharts();
  if (state.reportChartData) renderReportCharts();
});
$('#mobile-menu').addEventListener('click', () => $('#sidebar').classList.toggle('open'));
$('#user-menu-button').addEventListener('click', () => $('#user-menu').classList.toggle('hidden'));
$('#logout-button').addEventListener('click', () => { clearToken(); location.replace('./index.html'); });
document.addEventListener('keydown', (event) => {
  const tagName = event.target?.tagName?.toLowerCase();
  const isTypingLongText = tagName === 'textarea';
  const globalSearchOpen = !$('#global-search-modal')?.classList.contains('hidden');
  const reasonOpen = !$('#reason-modal')?.classList.contains('hidden');
  const auditOpen = !$('#audit-modal')?.classList.contains('hidden');
  const documentOpen = !$('#document-modal')?.classList.contains('hidden');
  const embroideryOpen = !$('#embroidery-modal')?.classList.contains('hidden');

  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    if (globalSearchOpen) closeGlobalSearch();
    else openGlobalSearch();
    return;
  }

  if (event.key === 'Escape') {
    if (globalSearchOpen) closeGlobalSearch();
    else if (embroideryOpen) closeEmbroideryModal();
    else if (reasonOpen) closeReasonModal(null);
    else if (auditOpen) closeAuditModal();
    else if (documentOpen) closeDocumentModal();
    return;
  }

  if (globalSearchOpen) {
    handleGlobalSearchKeydown(event);
    return;
  }

  if (documentOpen && event.key === 'Enter' && !event.shiftKey && !isTypingLongText) {
    event.preventDefault();
    if (state.documentWizardStep < 3) $('#wizard-next')?.click();
    else $('#save-document')?.click();
    return;
  }
});

window.openDocumentModal = openDocumentModal;
refreshIcons();
loadInitialData().then(() => {
  const urlParams = new URLSearchParams(window.location.search);
  const editId = urlParams.get('edit');
  const embroideryIdParam = urlParams.get('embroidery_id');
  if (editId) {
    openDocumentModal(Number(editId)).catch(showGlobalError);
    window.history.replaceState({}, document.title, window.location.pathname);
  } else if (embroideryIdParam) {
    switchView('embroidery').then(() => openEmbroideryModal(Number(embroideryIdParam))).catch(showGlobalError);
    window.history.replaceState({}, document.title, window.location.pathname);
  }
}).catch((error) => {
  if (error.status === 401) { clearToken(); location.replace('./index.html'); }
  else showGlobalError(error);
});

// ============================================================
// เอกสารแนบจัดซื้อจัดจ้างภาครัฐ (Attachment Documents)
// ============================================================

const ATTACH_TYPES_FE = {
  'id-card':        { label: 'สำเนาบัตรประจำตัวประชาชน',           hasExpiry: true  },
  'commercial-reg': { label: 'ใบทะเบียนพาณิชย์',                   hasExpiry: false },
  'sme-gp':         { label: 'หนังสือรับรองการขึ้นทะเบียน SME-GP', hasExpiry: true  }
};
const ATTACH_WARN_DAYS = 30; // แจ้งเตือนล่วงหน้า 30 วัน

/** คำนวณจำนวนวันจนถึงวันหมดอายุ */
function daysUntilExpiry(expiryDateStr) {
  if (!expiryDateStr) return null;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const expiry = new Date(expiryDateStr); expiry.setHours(0, 0, 0, 0);
  return Math.round((expiry - today) / 86400000);
}

/** สถานะเอกสาร → class + ข้อความ */
function attachExpiryStatus(expiryDateStr) {
  const days = daysUntilExpiry(expiryDateStr);
  if (days === null) return { cls: 'attach-ok',      text: 'ไม่มีวันหมดอายุ' };
  if (days < 0)      return { cls: 'attach-expired', text: `หมดอายุแล้ว (${Math.abs(days)} วันที่ผ่านมา)` };
  if (days <= ATTACH_WARN_DAYS) return { cls: 'attach-warn', text: `หมดอายุใน ${days} วัน` };
  return { cls: 'attach-ok', text: `ใช้ได้ถึง ${new Date(expiryDateStr).toLocaleDateString('th-TH', { year:'numeric',month:'long',day:'numeric' })}` };
}

/** แสดง badge + ปรับปุ่มตามสถานะ */
function renderAttachRow(type, hasPdf, expiryDate) {
  const badge   = $(`#attach-status-${type}`);
  const preview = $(`#attach-preview-${type}`);
  const del     = $(`#attach-delete-${type}`);
  const expInput = $(`#attach-expiry-${type}`);

  if (!hasPdf) {
    badge.className = 'attach-status-badge attach-missing';
    badge.textContent = 'ยังไม่มีไฟล์';
    if (preview) preview.disabled = true;
    if (del) del.disabled = true;
    return;
  }

  if (preview) preview.disabled = false;
  if (del) del.disabled = false;

  if (expiryDate) {
    const { cls, text } = attachExpiryStatus(expiryDate);
    badge.className = `attach-status-badge ${cls}`;
    badge.textContent = text;
    if (expInput) expInput.value = expiryDate;
  } else {
    badge.className = 'attach-status-badge attach-ok';
    badge.textContent = 'มีไฟล์แล้ว ✓';
  }
}

/** โหลด metadata (ไม่โหลด PDF ตัวจริง) */
async function loadAttachmentMeta() {
  try {
    const { data } = await request('/settings/attachments/meta');
    if (!data) return;

    renderAttachRow('id-card',        data.has_id_card,       data.attach_id_card_expiry);
    renderAttachRow('commercial-reg', data.has_commercial_reg, null);
    renderAttachRow('sme-gp',         data.has_sme_gp,        data.attach_sme_gp_expiry);

    // แสดง banner แจ้งเตือนหมดอายุในส่วนบนของ attach section
    renderAttachExpiryAlerts(data);
  } catch (err) {
    console.warn('loadAttachmentMeta error:', err.message);
  }
}

function renderAttachExpiryAlerts(data) {
  const container = $('#attach-expiry-alerts');
  const tabBadge  = $('#tab-attach-badge');
  const alerts    = [];
  let hasExpired  = false;
  let hasWarn     = false;

  const checkExpiry = (expiryStr, label) => {
    const days = daysUntilExpiry(expiryStr);
    if (days === null) return;
    if (days < 0) {
      alerts.push(`<div class="attach-alert attach-alert-expired"><i data-lucide="alert-circle"></i> <strong>${label}</strong> หมดอายุแล้ว ${Math.abs(days)} วันที่ผ่านมา — กรุณาอัปโหลดเอกสารใหม่</div>`);
      hasExpired = true;
    } else if (days <= ATTACH_WARN_DAYS) {
      alerts.push(`<div class="attach-alert attach-alert-warn"><i data-lucide="clock"></i> <strong>${label}</strong> จะหมดอายุในอีก <strong>${days} วัน</strong> — กรุณาต่ออายุและอัปโหลดเอกสารใหม่</div>`);
      hasWarn = true;
    }
  };

  checkExpiry(data.attach_id_card_expiry, 'บัตรประจำตัวประชาชน');
  checkExpiry(data.attach_sme_gp_expiry,  'หนังสือรับรอง SME-GP');

  if (container) container.innerHTML = alerts.join('');

  if (tabBadge) {
    if (hasExpired) {
      tabBadge.textContent = 'หมดอายุ';
      tabBadge.className = 'settings-tab-badge badge-expired';
    } else if (hasWarn) {
      tabBadge.textContent = '⚠️ ใกล้หมด';
      tabBadge.className = 'settings-tab-badge';
    } else {
      tabBadge.className = 'settings-tab-badge hidden';
    }
  }

  refreshIcons();
}

/** อัปโหลด PDF ไปยัง backend */
async function uploadAttachmentFile(type, file, expiryDate) {
  const fd = new FormData();
  fd.append('file', file);
  if (expiryDate) fd.append('expiry', expiryDate);
  await request(`/settings/attachment/${type}`, { method: 'POST', body: fd });
}

/** Event: เลือกไฟล์ → อัปโหลดทันที */
$$('[data-attach-type]').forEach((input) => {
  if (input.type !== 'file') return;
  input.addEventListener('change', async () => {
    const type    = input.dataset.attachType;
    const file    = input.files[0];
    if (!file) return;
    const expiryInput = $(`#attach-expiry-${type}`);
    const expiry  = expiryInput ? expiryInput.value : null;
    const badge   = $(`#attach-status-${type}`);
    badge.className = 'attach-status-badge';
    badge.textContent = 'กำลังอัปโหลด…';
    try {
      await uploadAttachmentFile(type, file, expiry || null);
      showToast(`อัปโหลด ${ATTACH_TYPES_FE[type].label} สำเร็จ`);
      await loadAttachmentMeta();
    } catch (err) {
      showGlobalError(err);
      badge.textContent = 'อัปโหลดไม่สำเร็จ';
    } finally {
      input.value = '';
    }
  });
});

/** Event: บันทึกวันหมดอายุ (เมื่อ blur จาก input) */
$$('.attach-expiry-input').forEach((input) => {
  input.addEventListener('change', async () => {
    const type = input.id.replace('attach-expiry-', '');
    if (!input.value) return;
    try {
      await request(`/settings/attachment/${type}/expiry`, {
        method: 'PUT',
        body: JSON.stringify({ expiry: input.value })
      });
      showToast('บันทึกวันหมดอายุแล้ว');
      await loadAttachmentMeta();
    } catch (err) { showGlobalError(err); }
  });
});

/** Event: ดูตัวอย่าง PDF */
$$('[id^="attach-preview-"]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const type = btn.dataset.attachType;
    try {
      btn.disabled = true;
      btn.textContent = 'กำลังโหลด…';
      const { data } = await request(`/settings/attachment/${type}`);
      if (!data) return showToast('ไม่พบไฟล์');
      // เปิด base64 PDF ใน tab ใหม่
      const byteStr = atob(data.split(',')[1]);
      const bytes   = new Uint8Array(byteStr.length).map((_, i) => byteStr.charCodeAt(i));
      const blob    = new Blob([bytes], { type: 'application/pdf' });
      window.open(URL.createObjectURL(blob), '_blank');
    } catch (err) { showGlobalError(err); }
    finally {
      btn.disabled = false;
      btn.innerHTML = '<i data-lucide="eye"></i> ดูตัวอย่าง';
      refreshIcons();
    }
  });
});

/** Event: ลบเอกสาร */
$$('[id^="attach-delete-"]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const type  = btn.dataset.attachType;
    const label = ATTACH_TYPES_FE[type]?.label || type;
    if (!confirm(`ลบ ${label} ออกจากระบบ?`)) return;
    try {
      await request(`/settings/attachment/${type}`, { method: 'DELETE' });
      showToast(`ลบ ${label} แล้ว`);
      await loadAttachmentMeta();
    } catch (err) { showGlobalError(err); }
  });
});

// ---- แจ้งเตือนหมดอายุบน Dashboard (แสดงทุกครั้งที่โหลด) ----
async function checkAttachExpiryForDashboard() {
  try {
    const { data } = await request('/settings/attachments/meta');
    if (!data) return;
    const notices = [];
    const check = (expiryStr, label) => {
      const days = daysUntilExpiry(expiryStr);
      if (days === null) return;
      if (days < 0) notices.push({ label, days, expired: true });
      else if (days <= ATTACH_WARN_DAYS) notices.push({ label, days, expired: false });
    };
    check(data.attach_id_card_expiry, 'บัตรประจำตัวประชาชน');
    check(data.attach_sme_gp_expiry, 'หนังสือรับรอง SME-GP');

    const container = $('#dashboard-attach-alerts');
    if (!container || notices.length === 0) return;
    container.innerHTML = notices.map((n) =>
      n.expired
        ? `<div class="attach-alert attach-alert-expired"><i data-lucide="alert-circle"></i> <strong>${n.label}</strong> หมดอายุแล้ว — กรุณาไปที่ ตั้งค่าระบบ → อัปโหลดเอกสารใหม่</div>`
        : `<div class="attach-alert attach-alert-warn"><i data-lucide="clock"></i> <strong>${n.label}</strong> จะหมดอายุในอีก <strong>${n.days} วัน</strong></div>`
    ).join('');
    container.classList.remove('hidden');
    refreshIcons();
  } catch { /* silent */ }
}

// ---- สลับแท็บในหน้าตั้งค่าระบบ (Settings Tabs) ----
function initSettingsTabs() {
  const tabBtns = $$('.settings-tab-btn');
  const panes   = $$('.settings-tab-pane');
  if (!tabBtns.length) return;

  function activateTab(tabKey) {
    tabBtns.forEach((btn) => {
      const active = btn.dataset.settingsTab === tabKey;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    panes.forEach((pane) => {
      pane.classList.toggle('active', pane.dataset.settingsPane === tabKey);
    });
    localStorage.setItem('tong_settings_active_tab', tabKey);
    refreshIcons();
  }

  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => activateTab(btn.dataset.settingsTab));
  });

  const saved = localStorage.getItem('tong_settings_active_tab') || 'shop';
  const isValid = Array.from(tabBtns).some((b) => b.dataset.settingsTab === saved);
  activateTab(isValid ? saved : 'shop');
}

initSettingsTabs();

// ============================================================
// Repair Tickets & Subcontracting Consent (งานรับซ่อมและสัญญาส่งต่อ)
// ============================================================

const REPAIR_DEVICE_LABELS = {
  notebook: 'โน้ตบุ๊ก',
  pc: 'คอมพิวเตอร์ตั้งโต๊ะ',
  'all-in-one': 'All-in-One PC',
  macbook: 'MacBook / iMac',
  printer: 'เครื่องพิมพ์',
  monitor: 'จอภาพ',
  other: 'อุปกรณ์อื่น ๆ'
};

const REPAIR_STATUS_LABELS = {
  PENDING: { label: 'รอดำเนินการ', cls: 'badge-warning' },
  SENT_OUT: { label: 'ส่งศูนย์เฉพาะทาง', cls: 'badge-warning', style: 'background:#fef3c7;color:#92400e;border:1px solid #fde68a;' },
  IN_PROGRESS: { label: 'กำลังซ่อม', cls: 'badge-info', style: 'background:#e0f2fe;color:#0369a1;border:1px solid #bae6fd;' },
  DONE: { label: 'ซ่อมเสร็จแล้ว', cls: 'badge-success', style: 'background:#dcfce7;color:#15803d;border:1px solid #bbf7d0;' },
  DELIVERED: { label: 'ส่งมอบแล้ว', cls: '', style: 'background:#e0e7ff;color:#3730a3;border:1px solid #c7d2fe;' },
  CANCELLED: { label: 'ยกเลิก', cls: 'badge-danger' }
};

async function populateRepairCustomerSelect(selectedId = null) {
  if (!state.customers || !state.customers.length) {
    try {
      const res = await request('/customers?limit=200&page=1&status=active');
      state.customers = res.data || [];
    } catch { state.customers = []; }
  }
  const sel = $('#repair-customer-id');
  if (!sel) return;
  sel.innerHTML = '<option value="">-- เลือกลูกค้า --</option>' + (state.customers || []).map((c) => {
    const isSel = selectedId && String(c.id) === String(selectedId) ? 'selected' : '';
    const code = c.code ? `[${c.code}] ` : '';
    return `<option value="${c.id}" ${isSel}>${code}${escapeHtml(c.name)} (${c.phone || '-'})</option>`;
  }).join('');
}

async function loadRepairs() {
  const table = $('#repairs-table');
  if (!table) return;
  table.innerHTML = '<tr><td colspan="9" class="table-empty">กำลังโหลดข้อมูลงานรับซ่อม...</td></tr>';

  const search = $('#repair-search')?.value?.trim() || '';
  const status = $('#repair-status-filter')?.value || 'all';

  try {
    const res = await request(`/repairs?search=${encodeURIComponent(search)}&status=${encodeURIComponent(status)}&limit=100`);
    const repairs = res.data || [];
    state.repairs = repairs;

    if (!repairs.length) {
      table.innerHTML = '<tr><td colspan="9" class="table-empty">ไม่พบข้อมูลงานรับซ่อม</td></tr>';
      return;
    }

    table.innerHTML = repairs.map((r) => {
      const devLabel = REPAIR_DEVICE_LABELS[r.device_type] || r.device_type;
      const subBadge = r.is_subcontract
        ? '<span class="badge" style="background:#fffbeb;color:#b45309;border:1px solid #fde68a;font-size:11px;" title="ยินยอมส่งต่อศูนย์เฉพาะทาง">⚠️ ส่งศูนย์เฉพาะทาง</span>'
        : '<span class="badge" style="background:#f1f5f9;color:#475569;font-size:11px;">ซ่อมในร้าน</span>';

      return `<tr>
        <td>
          <div><strong style="color:var(--primary);cursor:pointer;" class="repair-print-link" data-repair-id="${r.id}" title="คลิกเพื่อพิมพ์ใบรับซ่อม">${escapeHtml(r.ticket_number)}</strong></div>
          ${r.appointment_date ? `<div style="font-size:11px;color:var(--muted);">นัด: ${dateThai(r.appointment_date)}</div>` : ''}
        </td>
        <td>${dateThai(r.ticket_date)}</td>
        <td>
          <div><strong>${escapeHtml(r.customer_name || '-')}</strong></div>
          <div style="font-size:12px;color:var(--muted);">${escapeHtml(r.customer_phone || '-')}</div>
        </td>
        <td>
          <div><strong>${escapeHtml(devLabel)}</strong>: ${escapeHtml(r.brand_model)}</div>
          ${r.serial_number ? `<div style="font-size:11px;color:var(--muted);">S/N: ${escapeHtml(r.serial_number)}</div>` : ''}
        </td>
        <td style="max-width:200px;white-space:normal;font-size:12px;" title="${escapeHtml(r.symptoms)}">
          ${escapeHtml(r.symptoms)}
        </td>
        <td>${subBadge}</td>
        <td>
          <select class="repair-quick-status" data-repair-id="${r.id}" style="font-size:12px;padding:3px 6px;border-radius:6px;border:1px solid var(--border);">
            <option value="PENDING" ${r.status==='PENDING'?'selected':''}>รอดำเนินการ</option>
            <option value="SENT_OUT" ${r.status==='SENT_OUT'?'selected':''}>ส่งศูนย์เฉพาะทาง</option>
            <option value="IN_PROGRESS" ${r.status==='IN_PROGRESS'?'selected':''}>กำลังซ่อม</option>
            <option value="DONE" ${r.status==='DONE'?'selected':''}>ซ่อมเสร็จแล้ว</option>
            <option value="DELIVERED" ${r.status==='DELIVERED'?'selected':''}>ส่งมอบแล้ว</option>
            <option value="CANCELLED" ${r.status==='CANCELLED'?'selected':''}>ยกเลิก</option>
          </select>
        </td>
        <td class="number">
          <div>฿${number(r.estimated_cost || 0)}</div>
          ${Number(r.deposit_amount) > 0 ? `<div style="font-size:11px;color:#16a34a;">มัดจำ: ฿${number(r.deposit_amount)}</div>` : ''}
        </td>
        <td>
          <div class="button-group" style="gap:4px;">
            <button class="btn btn-ghost btn-sm repair-btn-print" data-repair-id="${r.id}" title="พิมพ์ใบรับเครื่อง / สัญญาส่งต่อ" style="padding:4px 8px;">
              <i data-lucide="printer"></i>
            </button>
            <button class="btn btn-ghost btn-sm repair-btn-edit" data-repair-id="${r.id}" title="แก้ไขข้อมูล" style="padding:4px 8px;">
              <i data-lucide="edit"></i>
            </button>
            <button class="btn btn-ghost btn-sm repair-btn-convert" data-repair-id="${r.id}" title="เปิดบิลสร้างเอกสารเสนอราคา/แจ้งหนี้" style="padding:4px 8px;color:var(--primary);">
              <i data-lucide="file-plus"></i>
            </button>
            ${hasRole('admin') ? `<button class="btn btn-ghost btn-sm repair-btn-del" data-repair-id="${r.id}" title="ลบใบรับซ่อม" style="padding:4px 8px;color:#ef4444;"><i data-lucide="trash-2"></i></button>` : ''}
          </div>
        </td>
      </tr>`;
    }).join('');

    bindRepairTableEvents();
    refreshIcons();
  } catch (err) {
    table.innerHTML = `<tr><td colspan="9" class="table-empty" style="color:#ef4444;">โหลดข้อมูลไม่สำเร็จ: ${escapeHtml(err.message)}</td></tr>`;
  }
}

function bindRepairTableEvents() {
  $$('.repair-print-link, .repair-btn-print').forEach((btn) => {
    btn.addEventListener('click', () => {
      window.open(`./print.html?repair_id=${btn.dataset.repairId}`, '_blank', 'noopener');
    });
  });

  $$('.repair-btn-edit').forEach((btn) => {
    btn.addEventListener('click', () => openRepairModal(btn.dataset.repairId));
  });

  $$('.repair-btn-convert').forEach((btn) => {
    btn.addEventListener('click', () => convertRepairToDocument(btn.dataset.repairId));
  });

  $$('.repair-btn-del').forEach((btn) => {
    btn.addEventListener('click', () => deleteRepairTicket(btn.dataset.repairId));
  });

  $$('.repair-quick-status').forEach((sel) => {
    sel.addEventListener('change', async (e) => {
      const id = sel.dataset.repairId;
      const newStatus = e.target.value;
      try {
        await request(`/repairs/${id}`, {
          method: 'PUT',
          body: JSON.stringify({ status: newStatus })
        });
        showToast(`อัปเดตสถานะงานซ่อมเป็น "${REPAIR_STATUS_LABELS[newStatus]?.label || newStatus}" แล้ว`);
        await loadRepairs();
      } catch (err) {
        showGlobalError(err);
        await loadRepairs();
      }
    });
  });
}

async function convertRepairToDocument(repairId) {
  try {
    const { data: ticket } = await request(`/repairs/${repairId}`);
    if (!ticket) return;

    await openDocumentModal();

    if (ticket.customer_id) {
      $('#doc-customer').value = String(ticket.customer_id);
      syncSelectedCustomerSnapshot();
    }

    clearDocumentItemOrderUndo();
    $('#document-items').innerHTML = '';

    const devLabel = REPAIR_DEVICE_LABELS[ticket.device_type] || ticket.device_type;
    addDocumentLine('item', {
      item_type: 'service',
      description: `ค่าบริการตรวจเช็ก/ซ่อมแซม ${devLabel} ยี่ห้อ/รุ่น ${ticket.brand_model}`,
      serial_number: ticket.serial_number || '',
      quantity: 1,
      unit: 'งาน',
      unit_price: Number(ticket.estimated_cost) || 0
    });

    if (ticket.symptoms) {
      addDocumentLine('note', {
        description: `อาการที่แจ้งซ่อม: ${ticket.symptoms}`
      });
    }

    $('#doc-remarks').value = `อ้างอิงใบรับเครื่องซ่อมเลขที่ ${ticket.ticket_number}`;
    updateDocumentPreview();
    showToast('ดึงข้อมูลจากใบรับซ่อมเข้าสู่แบบฟอร์มเอกสารเรียบร้อย');
  } catch (err) {
    showGlobalError(err);
  }
}

async function deleteRepairTicket(repairId) {
  if (!confirm('คุณต้องการลบใบรับซ่อมนี้หรือไม่? ข้อมูลจะถูกลบถาวร')) return;
  try {
    await request(`/repairs/${repairId}`, { method: 'DELETE' });
    showToast('ลบใบรับซ่อมเรียบร้อยแล้ว');
    await loadRepairs();
  } catch (err) {
    showGlobalError(err);
  }
}

async function openRepairModal(repairId = null) {
  const modal = $('#repair-modal');
  if (!modal) return;
  $('#repair-form').reset();
  $('#repair-edit-id').value = '';
  $('#repair-form-error').classList.add('hidden');
  $('#repair-date').value = today();
  $('#repair-is-subcontract').checked = true;
  $('#repair-subcontract-reason').value = 'มีอาการเสียเกี่ยวกับระบบวงจรไฟฟ้า/เมนบอร์ดขั้นสูง จำเป็นต้องใช้เครื่องมือและช่างชำนาญการเฉพาะทาง';
  $('#repair-estimated-cost').value = '0';
  $('#repair-deposit-amount').value = '0';
  $('#repair-status').value = 'PENDING';

  await populateRepairCustomerSelect();

  if (repairId) {
    $('#repair-modal-title').textContent = 'แก้ไขใบรับเครื่องซ่อม';
    try {
      const { data: ticket } = await request(`/repairs/${repairId}`);
      $('#repair-edit-id').value = ticket.id;
      $('#repair-date').value = ticket.ticket_date ? ticket.ticket_date.slice(0, 10) : today();
      $('#repair-customer-id').value = String(ticket.customer_id);
      $('#repair-appointment-date').value = ticket.appointment_date ? ticket.appointment_date.slice(0, 10) : '';
      $('#repair-device-type').value = ticket.device_type || 'notebook';
      $('#repair-brand-model').value = ticket.brand_model || '';
      $('#repair-serial-number').value = ticket.serial_number || '';
      $('#repair-passcode').value = ticket.passcode || '';
      $('#repair-accessories').value = ticket.accessories || '';
      $('#repair-symptoms').value = ticket.symptoms || '';
      $('#repair-physical-condition').value = ticket.physical_condition || '';
      $('#repair-is-subcontract').checked = ticket.is_subcontract !== false;
      $('#repair-subcontract-reason').value = ticket.subcontract_reason || '';
      $('#repair-estimated-cost').value = ticket.estimated_cost || 0;
      $('#repair-deposit-amount').value = ticket.deposit_amount || 0;
      $('#repair-status').value = ticket.status || 'PENDING';
      $('#repair-technician-notes').value = ticket.technician_notes || '';
    } catch (err) {
      showGlobalError(err);
      return;
    }
  } else {
    $('#repair-modal-title').textContent = 'เปิดใบรับเครื่องซ่อม / สัญญาส่งต่อศูนย์เฉพาะทาง';
  }

  modal.classList.remove('hidden');
  refreshIcons();
}

function closeRepairModal() {
  $('#repair-modal')?.classList.add('hidden');
}

async function handleRepairSubmit(e) {
  e.preventDefault();
  const errBox = $('#repair-form-error');
  errBox.classList.add('hidden');

  const editId = $('#repair-edit-id').value;
  const payload = {
    ticket_date: $('#repair-date').value,
    customer_id: Number($('#repair-customer-id').value),
    appointment_date: $('#repair-appointment-date').value || null,
    device_type: $('#repair-device-type').value,
    brand_model: $('#repair-brand-model').value.trim(),
    serial_number: $('#repair-serial-number').value.trim() || null,
    passcode: $('#repair-passcode').value.trim() || null,
    accessories: $('#repair-accessories').value.trim() || null,
    symptoms: $('#repair-symptoms').value.trim(),
    physical_condition: $('#repair-physical-condition').value.trim() || null,
    is_subcontract: $('#repair-is-subcontract').checked,
    subcontract_reason: $('#repair-subcontract-reason').value.trim() || null,
    estimated_cost: Number($('#repair-estimated-cost').value) || 0,
    deposit_amount: Number($('#repair-deposit-amount').value) || 0,
    status: $('#repair-status').value,
    technician_notes: $('#repair-technician-notes').value.trim() || null
  };

  if (!payload.customer_id) {
    errBox.textContent = 'กรุณาเลือกลูกค้า';
    errBox.classList.remove('hidden');
    return;
  }
  if (!payload.brand_model) {
    errBox.textContent = 'กรุณาระบุยี่ห้อ / รุ่น';
    errBox.classList.remove('hidden');
    return;
  }
  if (!payload.symptoms) {
    errBox.textContent = 'กรุณาระบุอาการเสีย';
    errBox.classList.remove('hidden');
    return;
  }

  try {
    let saved;
    if (editId) {
      const res = await request(`/repairs/${editId}`, {
        method: 'PUT',
        body: JSON.stringify(payload)
      });
      saved = res.data;
      showToast('บันทึกการแก้ไขใบรับซ่อมเรียบร้อย');
    } else {
      const res = await request('/repairs', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      saved = res.data;
      showToast(`เปิดใบรับซ่อม ${saved.ticket_number} เรียบร้อยแล้ว`);
    }

    closeRepairModal();
    await loadRepairs();

    if (!editId && saved && confirm(`สร้างใบรับซ่อม ${saved.ticket_number} สำเร็จ ต้องการพิมพ์ใบรับเครื่องและหนังสือสัญญาเลยหรือไม่?`)) {
      window.open(`./print.html?repair_id=${saved.id}`, '_blank', 'noopener');
    }
  } catch (err) {
    errBox.textContent = err.message || 'บันทึกไม่สำเร็จ';
    errBox.classList.remove('hidden');
  }
}

// Event Listeners สำหรับงานรับซ่อม
$('#open-repair-modal')?.addEventListener('click', () => openRepairModal());
$$('[data-close-repair]').forEach((el) => el.addEventListener('click', closeRepairModal));
$('#repair-form')?.addEventListener('submit', handleRepairSubmit);
$('#repair-filter-button')?.addEventListener('click', () => loadRepairs());
$('#repair-search')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') loadRepairs(); });
$('#repair-status-filter')?.addEventListener('change', () => loadRepairs());

// ============================================================================
// Collapsible Sidebar + Nav Badge + Dashboard Repair Jump
// ============================================================================
function updateSidebarRepairBadge(count) {
  const badge = $('#nav-repair-badge');
  if (!badge) return;
  const num = Number(count || 0);
  badge.textContent = num > 99 ? '99+' : String(num);
  badge.classList.toggle('hidden', num <= 0);
}

function applySidebarCollapsed(collapsed) {
  const layout = $('.app-layout');
  const btn = $('#sidebar-collapse-btn');
  if (!layout) return;
  layout.classList.toggle('sidebar-collapsed', collapsed);
  if (btn) {
    btn.innerHTML = `<i data-lucide="${collapsed ? 'panel-left-open' : 'panel-left-close'}"></i>`;
    btn.title = collapsed ? 'ขยายแถบเมนู' : 'พับแถบเมนู';
    refreshIcons();
  }
}

(function initSidebarCollapse() {
  const saved = localStorage.getItem('tong_billing_sidebar_collapsed') === '1';
  applySidebarCollapsed(saved);
  $('#sidebar-collapse-btn')?.addEventListener('click', () => {
    const next = !$('.app-layout')?.classList.contains('sidebar-collapsed');
    localStorage.setItem('tong_billing_sidebar_collapsed', next ? '1' : '0');
    applySidebarCollapsed(next);
  });
})();

$$('[data-repair-jump]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const targetStatus = btn.dataset.repairJump || 'all';
    const filterSelect = $('#repair-status-filter');
    if (filterSelect) filterSelect.value = targetStatus;
    await switchView('repairs');
  });
});

$('#dashboard-new-repair')?.addEventListener('click', async () => {
  await switchView('repairs');
  openRepairModal();
});

// ============================================================================
// Global Quick Search (Ctrl+K)
// ============================================================================
let globalSearchSeq = 0;
let globalSearchActiveIndex = -1;

function openGlobalSearch(initialQuery = '') {
  const modal = $('#global-search-modal');
  const input = $('#global-search-input');
  if (!modal || !input) return;
  modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  if (initialQuery) {
    input.value = initialQuery;
    runGlobalSearch(initialQuery);
  }
  setTimeout(() => {
    input.focus();
    input.select();
  }, 20);
  refreshIcons();
}

function closeGlobalSearch() {
  const modal = $('#global-search-modal');
  if (!modal) return;
  modal.classList.add('hidden');
  document.body.style.overflow = $('#document-modal')?.classList.contains('hidden') === false ? 'hidden' : '';
  globalSearchActiveIndex = -1;
}

function warrantyBadgeHtml(warranty) {
  if (!warranty) return '<span class="warranty-badge is-unspecified">ไม่ระบุ</span>';
  const st = warranty.status;
  const clsMap = {
    ACTIVE: 'is-active',
    LIFETIME: 'is-lifetime',
    EXPIRING_SOON: 'is-expiring',
    EXPIRED: 'is-expired',
    NONE: 'is-none',
    UNSPECIFIED: 'is-unspecified'
  };
  const cls = clsMap[st] || 'is-unspecified';
  const endText = warranty.end_date ? ` · หมด ${dateThai(warranty.end_date)}` : '';
  return `<span class="warranty-badge ${cls}">${escapeHtml(warranty.status_label || 'ไม่ระบุ')}${st === 'EXPIRED' ? endText : ''}</span>`;
}

async function runGlobalSearch(rawQuery) {
  const container = $('#global-search-results');
  if (!container) return;
  const q = String(rawQuery || '').trim();
  globalSearchActiveIndex = -1;

  if (!q) {
    container.innerHTML = `
      <div class="quick-search-empty">
        <i data-lucide="sparkles"></i>
        <strong>พิมพ์คำค้นหาเพื่อกระโดดไปยังข้อมูลได้ทันที</strong>
        <span>รองรับเลขที่เอกสาร (เช่น QT, IN, RC), ใบรับซ่อม (RP), หมายเลข S/N, ชื่อลูกค้า หรือเบอร์โทร</span>
      </div>`;
    refreshIcons();
    return;
  }

  const seq = ++globalSearchSeq;
  container.innerHTML = cardSkeletonLoading(3);

  try {
    const res = await request(`/search?q=${encodeURIComponent(q)}`, { cache: 'no-store' });
    if (seq !== globalSearchSeq) return;

    const groups = [];

    if (res.serials?.length) {
      groups.push(`
        <div class="quick-search-group">
          <div class="quick-search-group-title"><i data-lucide="shield-check"></i> เช็คประกัน & S/N (${res.serials.length})</div>
          ${res.serials.map((s) => `
            <button type="button" class="quick-search-item" data-gs-action="warranty" data-gs-value="${escapeHtml(s.serial_number)}">
              <div class="quick-search-item-main">
                <strong><span class="sn-chip">${escapeHtml(s.serial_number)}</span> ${escapeHtml(s.description)}</strong>
                <small>${escapeHtml(s.customer_name)} · เอกสาร ${escapeHtml(s.document_number)} (${dateThai(s.document_date)})</small>
              </div>
              <div class="quick-search-item-meta">${warrantyBadgeHtml(s.warranty)}</div>
            </button>`).join('')}
        </div>`);
    }

    if (res.documents?.length) {
      groups.push(`
        <div class="quick-search-group">
          <div class="quick-search-group-title"><i data-lucide="file-text"></i> เอกสาร (${res.documents.length})</div>
          ${res.documents.map((d) => `
            <button type="button" class="quick-search-item" data-gs-action="document" data-gs-value="${d.id}">
              <div class="quick-search-item-main">
                <strong>${escapeHtml(d.document_number)} · ${escapeHtml(d.customer_name)}</strong>
                <small>${DOC_LABELS[d.document_type] || d.document_type} · ${dateThai(d.document_date)}</small>
              </div>
              <div class="quick-search-item-meta">
                <strong>${money(d.grand_total)}</strong>
                <span class="status-badge status-${d.status}">${documentStatusLabel(d.status, d.document_type)}</span>
              </div>
            </button>`).join('')}
        </div>`);
    }

    if (res.repairs?.length) {
      groups.push(`
        <div class="quick-search-group">
          <div class="quick-search-group-title"><i data-lucide="wrench"></i> งานรับซ่อม (${res.repairs.length})</div>
          ${res.repairs.map((r) => {
            const st = REPAIR_STATUS_LABELS[r.status] || { label: r.status, cls: '' };
            return `
              <button type="button" class="quick-search-item" data-gs-action="repair" data-gs-value="${r.id}">
                <div class="quick-search-item-main">
                  <strong>${escapeHtml(r.ticket_number)} · ${escapeHtml(r.brand_model || '-')}</strong>
                  <small>${escapeHtml(r.customer_name)}${r.serial_number ? ` · S/N: ${escapeHtml(r.serial_number)}` : ''} · ${escapeHtml((r.symptoms || '').slice(0, 60))}</small>
                </div>
                <div class="quick-search-item-meta">
                  <span class="badge ${st.cls || ''}" style="${st.style || ''}">${escapeHtml(st.label)}</span>
                </div>
              </button>`;
          }).join('')}
        </div>`);
    }

    if (res.embroidery?.length) {
      groups.push(`
        <div class="quick-search-group">
          <div class="quick-search-group-title"><i data-lucide="scissors"></i> งานปักเสื้อนักเรียน (${res.embroidery.length})</div>
          ${res.embroidery.map((o) => {
            const st = EMBROIDERY_STATUS_LABELS[o.status] || { label: o.status, cls: '' };
            return `
              <button type="button" class="quick-search-item" data-gs-action="embroidery" data-gs-value="${o.id}">
                <div class="quick-search-item-main">
                  <strong>${escapeHtml(o.order_number)} · ${escapeHtml(o.customer_name)}${o.school_name ? ` (${escapeHtml(o.school_name)})` : ''}</strong>
                  <small>${escapeHtml(o.embroidery_names || '-')} · ${o.total_quantity} ตัว${o.storage_location ? ` · เก็บที่: ${escapeHtml(o.storage_location)}` : ''}</small>
                </div>
                <div class="quick-search-item-meta">
                  <span class="badge ${st.cls || ''}" style="${st.style || ''}">${escapeHtml(st.label)}</span>
                </div>
              </button>`;
          }).join('')}
        </div>`);
    }

    if (res.customers?.length) {
      groups.push(`
        <div class="quick-search-group">
          <div class="quick-search-group-title"><i data-lucide="users"></i> รายชื่อลูกค้า (${res.customers.length})</div>
          ${res.customers.map((c) => `
            <button type="button" class="quick-search-item" data-gs-action="customer" data-gs-value="${escapeHtml(c.name)}">
              <div class="quick-search-item-main">
                <strong>${c.code ? `[${escapeHtml(c.code)}] ` : ''}${escapeHtml(c.name)}</strong>
                <small>${CUSTOMER_TYPE_LABELS[c.customer_type] || c.customer_type}${c.phone ? ` · โทร ${escapeHtml(c.phone)}` : ''}</small>
              </div>
              <div class="quick-search-item-meta"><i data-lucide="arrow-right"></i></div>
            </button>`).join('')}
        </div>`);
    }

    if (!groups.length) {
      container.innerHTML = `
        <div class="quick-search-empty">
          <i data-lucide="search-x"></i>
          <strong>ไม่พบข้อมูลที่ตรงกับ "${escapeHtml(q)}"</strong>
          <span>ลองค้นหาด้วยคำสั้นลง หรือตรวจสอบตัวสะกดของเลขเอกสาร / S/N</span>
        </div>`;
    } else {
      container.innerHTML = groups.join('');
    }
    refreshIcons();
  } catch (err) {
    if (seq !== globalSearchSeq) return;
    container.innerHTML = `<div class="quick-search-empty"><i data-lucide="alert-circle"></i><strong>ค้นหาไม่สำเร็จ</strong><span>${escapeHtml(err.message || String(err))}</span></div>`;
    refreshIcons();
  }
}

function handleGlobalSearchKeydown(event) {
  const items = $$('#global-search-results .quick-search-item');
  if (!items.length) return;
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    globalSearchActiveIndex = (globalSearchActiveIndex + 1) % items.length;
    items.forEach((el, i) => el.classList.toggle('active', i === globalSearchActiveIndex));
    items[globalSearchActiveIndex]?.scrollIntoView({ block: 'nearest' });
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    globalSearchActiveIndex = globalSearchActiveIndex <= 0 ? items.length - 1 : globalSearchActiveIndex - 1;
    items.forEach((el, i) => el.classList.toggle('active', i === globalSearchActiveIndex));
    items[globalSearchActiveIndex]?.scrollIntoView({ block: 'nearest' });
  } else if (event.key === 'Enter' && globalSearchActiveIndex >= 0) {
    event.preventDefault();
    items[globalSearchActiveIndex]?.click();
  }
}

$('#global-search-trigger')?.addEventListener('click', () => openGlobalSearch());
$$('[data-close-global-search]').forEach((el) => el.addEventListener('click', closeGlobalSearch));
$('#global-search-input')?.addEventListener('input', debounce((e) => runGlobalSearch(e.target.value), 220));
$('#global-search-results')?.addEventListener('click', async (event) => {
  const item = event.target.closest('.quick-search-item');
  if (!item) return;
  const action = item.dataset.gsAction;
  const value = item.dataset.gsValue;
  closeGlobalSearch();
  if (action === 'document') {
    window.open(`./print.html?id=${Number(value)}`, '_blank', 'noopener');
  } else if (action === 'repair') {
    await switchView('repairs');
    openRepairModal(Number(value));
  } else if (action === 'embroidery') {
    await switchView('embroidery');
    openEmbroideryModal(Number(value));
  } else if (action === 'warranty') {
    if ($('#warranty-search-input')) $('#warranty-search-input').value = value || '';
    await switchView('warranty');
  } else if (action === 'customer') {
    await switchView('customers');
    if ($('#customer-search')) {
      $('#customer-search').value = value || '';
      await loadCustomers(value || '');
    }
  }
});

// ============================================================================
// Warranty & S/N Lookup View
// ============================================================================
async function loadWarrantyLookup(forcedQuery = null) {
  const input = $('#warranty-search-input');
  if (forcedQuery !== null && input) input.value = forcedQuery;
  const q = (input?.value || '').trim();

  const itemsTable = $('#warranty-items-table');
  const timeline = $('#warranty-repairs-timeline');
  if (itemsTable) itemsTable.innerHTML = tableLoading(8, 'กำลังค้นหาข้อมูลประกันและ S/N...', 4);
  if (timeline) timeline.innerHTML = cardSkeletonLoading(2);

  try {
    const res = await request(`/search/warranty?q=${encodeURIComponent(q)}`, { cache: 'no-store' });
    const summary = res.summary || { total_items: 0, active_warranty: 0, expiring_soon: 0, expired: 0, total_repairs: 0 };

    if ($('#warranty-stat-total')) $('#warranty-stat-total').textContent = summary.total_items;
    if ($('#warranty-stat-active')) $('#warranty-stat-active').textContent = summary.active_warranty;
    if ($('#warranty-stat-expiring')) $('#warranty-stat-expiring').textContent = summary.expiring_soon;
    if ($('#warranty-stat-repairs')) $('#warranty-stat-repairs').textContent = summary.total_repairs;
    if ($('#warranty-stat-mode')) {
      $('#warranty-stat-mode').textContent = q ? `ผลการค้นหา "${q}"` : 'รายการล่าสุดในระบบ';
    }

    const items = res.items || [];
    if ($('#warranty-items-count')) $('#warranty-items-count').textContent = `${items.length} รายการ`;
    if (itemsTable) {
      if (!items.length) {
        itemsTable.innerHTML = tableEmpty(
          8,
          'shield-off',
          q ? `ไม่พบรายการสินค้า/ประกันสำหรับ "${q}"` : 'ยังไม่มีรายการที่ระบุ S/N หรือระยะเวลารับประกัน',
          'เมื่อออกเอกสารที่มีการระบุ S/N หรือระยะเวลารับประกัน ข้อมูลจะปรากฏในหน้านี้โดยอัตโนมัติ'
        );
      } else {
        itemsTable.innerHTML = items.map((row) => `
          <tr>
            <td>${row.serial_number ? `<span class="sn-chip">${escapeHtml(row.serial_number)}</span>` : '<span class="muted">-</span>'}</td>
            <td><strong>${escapeHtml(row.description)}</strong><div style="font-size:12px;color:var(--muted);">${row.quantity} ${escapeHtml(row.unit || '')} · ${money(row.line_total)}</div></td>
            <td><strong>${escapeHtml(row.customer_name)}</strong>${row.customer_phone ? `<div style="font-size:12px;color:var(--muted);">${escapeHtml(row.customer_phone)}</div>` : ''}</td>
            <td><span class="type-badge">${DOC_LABELS[row.document_type] || row.document_type}</span> <strong>${escapeHtml(row.document_number)}</strong></td>
            <td>${dateThai(row.document_date)}</td>
            <td>${escapeHtml(row.warranty_period || '-')}${row.warranty?.end_date ? `<div style="font-size:11.5px;color:var(--muted);">หมด ${dateThai(row.warranty.end_date)}</div>` : ''}</td>
            <td>${warrantyBadgeHtml(row.warranty)}</td>
            <td class="actions-cell">
              <a class="icon-button" href="./print.html?id=${row.document_id}" target="_blank" rel="noopener" title="เปิดดู/พิมพ์เอกสาร"><i data-lucide="printer"></i></a>
            </td>
          </tr>`).join('');
      }
    }

    const repairs = res.repairs || [];
    if ($('#warranty-repairs-count')) $('#warranty-repairs-count').textContent = `${repairs.length} รายการ`;
    if (timeline) {
      if (!repairs.length) {
        timeline.innerHTML = `
          <div class="empty-state">
            <i data-lucide="wrench"></i>
            <strong>${q ? `ไม่พบประวัติงานรับซ่อมสำหรับ "${escapeHtml(q)}"` : 'ยังไม่มีประวัติงานซ่อมที่ระบุ S/N'}</strong>
            <span>ข้อมูลใบรับเครื่องซ่อมที่มี S/N หรือตรงกับคำค้นหาจะแสดงเป็นไทม์ไลน์ที่นี่</span>
          </div>`;
      } else {
        timeline.innerHTML = repairs.map((r) => {
          const st = REPAIR_STATUS_LABELS[r.status] || { label: r.status, cls: '' };
          return `
            <article class="warranty-timeline-card">
              <div class="warranty-timeline-main">
                <div class="warranty-timeline-head">
                  <strong>${escapeHtml(r.ticket_number)}</strong>
                  <span class="badge ${st.cls || ''}" style="${st.style || ''}">${escapeHtml(st.label)}</span>
                  ${r.is_subcontract ? '<span class="badge badge-warning" style="font-size:11px;">ส่งต่อศูนย์เฉพาะทาง</span>' : ''}
                  ${r.serial_number ? `<span class="sn-chip">S/N: ${escapeHtml(r.serial_number)}</span>` : ''}
                </div>
                <p class="warranty-timeline-symptoms"><strong>${escapeHtml(r.brand_model || '-')}</strong> — ${escapeHtml(r.symptoms || '-')}</p>
                ${r.technician_notes ? `<p class="warranty-timeline-symptoms" style="color:var(--muted);font-size:12.5px;">บันทึกช่าง: ${escapeHtml(r.technician_notes)}</p>` : ''}
                <div class="warranty-timeline-meta">
                  <span>ลูกค้า: ${escapeHtml(r.customer_name)}${r.customer_phone ? ` (${escapeHtml(r.customer_phone)})` : ''}</span>
                  <span>รับเครื่อง: ${dateThai(r.ticket_date)}</span>
                  <span>ประเมินราคา: ${money(r.estimated_cost || 0)}</span>
                </div>
              </div>
              <div class="actions-cell">
                <button type="button" class="btn btn-secondary btn-small" data-warranty-open-repair="${r.id}"><i data-lucide="pencil"></i> ดู/แก้ไข</button>
                <a class="btn btn-ghost btn-small" href="./print.html?repair_id=${r.id}" target="_blank" rel="noopener"><i data-lucide="printer"></i> พิมพ์ใบซ่อม</a>
              </div>
            </article>`;
        }).join('');
      }
    }
    refreshIcons();
  } catch (error) {
    showGlobalError(error);
  }
}

$('#warranty-search-form')?.addEventListener('submit', (e) => {
  e.preventDefault();
  loadWarrantyLookup();
});
$('#warranty-search-clear')?.addEventListener('click', () => {
  if ($('#warranty-search-input')) $('#warranty-search-input').value = '';
  loadWarrantyLookup('');
});
$('#warranty-repairs-timeline')?.addEventListener('click', async (event) => {
  const btn = event.target.closest('[data-warranty-open-repair]');
  if (!btn) return;
  const repairId = Number(btn.dataset.warrantyOpenRepair);
  await switchView('repairs');
  openRepairModal(repairId);
});

// ============================================================================
// Embroidery Module (งานปักเสื้อนักเรียน)
// ============================================================================
const EMBROIDERY_STATUS_LABELS = {
  RECEIVED: { label: 'รับผ้าแล้ว', cls: 'badge-warning', style: 'background:#fef3c7;color:#92400e;border:1px solid #fde68a;' },
  QUEUED: { label: 'รอคิวปัก', cls: 'badge-info', style: 'background:#e0f2fe;color:#0369a1;border:1px solid #bae6fd;' },
  EMBROIDERING: { label: 'กำลังปัก', cls: 'badge-info', style: 'background:#f3e8ff;color:#6b21a8;border:1px solid #d8b4fe;' },
  DONE: { label: 'ปักเสร็จรอรับ', cls: 'badge-success', style: 'background:#dcfce7;color:#15803d;border:1px solid #bbf7d0;' },
  DELIVERED: { label: 'ส่งมอบแล้ว', cls: '', style: 'background:#e0e7ff;color:#3730a3;border:1px solid #c7d2fe;' },
  CANCELLED: { label: 'ยกเลิก', cls: 'badge-danger' }
};

const THREAD_COLOR_MAP = {
  'น้ำเงินเข้ม': '#1d4ed8',
  'น้ำเงิน': '#2563eb',
  'แดง': '#dc2626',
  'กรมท่า': '#1e293b',
  'ขาว': '#f8fafc',
  'ดำ': '#111827',
  'เหลือง': '#eab308',
  'เขียว': '#16a34a',
  'ส้ม': '#ea580c',
  'ชมพู': '#ec4899',
  'ม่วง': '#7e22ce',
  'ทอง': '#ca8a04'
};

function updateSidebarEmbroideryBadge(count) {
  const badge = $('#nav-embroidery-badge');
  if (!badge) return;
  const num = Number(count || 0);
  badge.textContent = num > 99 ? '99+' : String(num);
  badge.classList.toggle('hidden', num <= 0);
}

async function loadEmbroideryMeta() {
  try {
    const res = await request('/embroidery/meta', { cache: 'no-store' });
    const summary = res.summary || {};
    if ($('#emb-stat-queued')) $('#emb-stat-queued').textContent = (summary.received || 0) + (summary.queued || 0);
    if ($('#emb-stat-working')) $('#emb-stat-working').textContent = summary.embroidering || 0;
    if ($('#emb-stat-garments')) $('#emb-stat-garments').textContent = summary.pending_garments || 0;
    if ($('#emb-stat-done')) $('#emb-stat-done').textContent = summary.done || 0;
    if ($('#emb-stat-delivered')) $('#emb-stat-delivered').textContent = summary.delivered || 0;
    updateSidebarEmbroideryBadge(summary.active_total || 0);

    const schoolFilter = $('#embroidery-school-filter');
    if (schoolFilter) {
      const prev = schoolFilter.value;
      schoolFilter.innerHTML = '<option value="">ทุกโรงเรียน (Batch)</option>' +
        (res.schools || []).map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
      schoolFilter.value = prev;
    }

    state.embroiderySchools = Array.isArray(res.schools) ? res.schools : [];
    state.embroideryRates = {
      name_price: 40,
      abbr_price: 20,
      code_price: 0,
      star_price: 10,
      stripe_price: 10,
      crest_price: 50,
      remove_price: 20,
      ...(res.rates && typeof res.rates === 'object' ? res.rates : {})
    };

    const threadFilter = $('#embroidery-thread-filter');
    if (threadFilter) {
      const prev = threadFilter.value;
      threadFilter.innerHTML = '<option value="">ทุกสีไหม (Batch)</option>' +
        (res.thread_colors || []).map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join('');
      threadFilter.value = prev;
    }
  } catch { /* ignore meta error */ }
}

async function populateEmbroideryCustomerSelect(selectedId = null) {
  if (!state.customers || !state.customers.length) {
    try {
      const res = await request('/customers?limit=200&page=1&status=active');
      state.customers = res.data || [];
    } catch { state.customers = []; }
  }
  const sel = $('#embroidery-customer-id');
  if (!sel) return;
  sel.innerHTML = '<option value="">-- เลือกลูกค้า / ผู้ปกครอง --</option>' + (state.customers || []).map((c) => {
    const isSel = selectedId && String(c.id) === String(selectedId) ? 'selected' : '';
    const code = c.code ? `[${c.code}] ` : '';
    return `<option value="${c.id}" ${isSel}>${code}${escapeHtml(c.name)} (${escapeHtml(c.phone || '-')})</option>`;
  }).join('');
}

function summarizeItemDisplayTitle(it) {
  const parts = [];
  if (it.embroidery_name && String(it.embroidery_name).trim()) parts.push(String(it.embroidery_name).trim());
  if (it.student_code) parts.push(String(it.student_code).trim());
  if (it.level_marks) parts.push(String(it.level_marks).trim());
  if (it.school_crest) parts.push(`ตรา: ${String(it.school_crest).trim()}`);
  if (it.notes) parts.push(String(it.notes).trim());
  return parts.length ? parts.join(' · ') : 'งานปักเฉพาะจุด';
}

function buildEmbroideryLineMessage(order) {
  const shopName = state.settings?.shop_name_th || state.settings?.shop_name_en || 'ทางร้าน';
  const itemsText = (order.items || []).map((it) => `• ${summarizeItemDisplayTitle(it)} (${it.garment_type} x${it.quantity})`).join('\n');
  const balance = Math.max(0, Number(order.total_amount || 0) - Number(order.deposit_amount || 0));
  const locText = order.storage_location ? `\n📦 จุดเก็บ: ${order.storage_location}` : '';
  const balText = balance > 0 ? `\n💰 ยอดคงเหลือชำระวันรับ: ${money(balance)}` : '\n✅ ชำระครบเรียบร้อยแล้ว';
  return `สวัสดีครับ/ค่ะ คุณ${order.customer_name || ''}\nแจ้งอัปเดตงานปักเสื้อจาก ${shopName}\n🧾 เลขที่: ${order.order_number}${order.school_name ? ` (${order.school_name})` : ''}\n\nรายการปัก:\n${itemsText}\n\n✨ สถานะ: ${EMBROIDERY_STATUS_LABELS[order.status]?.label || order.status}${locText}${balText}\nสามารถติดต่อรับเสื้อได้ที่ร้านเลยนะครับ/คะ ขอบคุณครับ`;
}

async function loadEmbroideryOrders() {
  const table = $('#embroidery-table');
  if (!table) return;
  table.innerHTML = tableLoading(6, 'กำลังโหลดคิวงานปักเสื้อ...', 4);

  await loadEmbroideryMeta();

  const search = $('#embroidery-search')?.value || '';
  const status = $('#embroidery-status-filter')?.value || 'ACTIVE';
  const school = $('#embroidery-school-filter')?.value || '';
  const thread = $('#embroidery-thread-filter')?.value || '';

  try {
    const qs = new URLSearchParams({ search, status, school, thread_color: thread, limit: 100 });
    const res = await request(`/embroidery?${qs.toString()}`, { cache: 'no-store' });
    const rows = res.data || [];
    if ($('#embroidery-count')) $('#embroidery-count').textContent = `${res.pagination?.total || rows.length} รายการ`;

    if (!rows.length) {
      table.innerHTML = tableEmpty(6, 'scissors', 'ยังไม่มีออร์เดอร์งานปักในเงื่อนไขนี้', 'กดปุ่ม "+ รับงานปักเสื้อใหม่" เพื่อเริ่มบันทึกออร์เดอร์และพิมพ์ Tag ติดเสื้อ');
      refreshIcons();
      return;
    }

    table.innerHTML = rows.map((o) => {
      const items = Array.isArray(o.items) ? o.items : [];
      const itemsHtml = items.map((it) => {
        const dotColor = THREAD_COLOR_MAP[it.thread_color] || '#3b82f6';
        return `<div class="emb-item-preview-line">
          <span class="emb-thread-dot" style="background:${dotColor};" title="ไหมสี${escapeHtml(it.thread_color)}"></span>
          <strong>${escapeHtml(summarizeItemDisplayTitle(it))}</strong>
          <small style="color:var(--muted);">(${escapeHtml(it.garment_type)}${it.garment_size ? ` ${escapeHtml(it.garment_size)}` : ''} · สี${escapeHtml(it.thread_color)} · x${it.quantity})</small>
        </div>`;
      }).join('');
      const balance = Math.max(0, Number(o.total_amount || 0) - Number(o.deposit_amount || 0));
      const statusOptions = Object.entries(EMBROIDERY_STATUS_LABELS).map(([k, v]) =>
        `<option value="${k}" ${o.status === k ? 'selected' : ''}>${v.label}</option>`
      ).join('');

      return `
        <tr>
          <td>
            <strong>${escapeHtml(o.order_number)}</strong>
            <div style="font-size:12px;color:var(--muted);">รับ: ${dateThai(o.order_date)}</div>
            ${o.due_date ? `<div style="font-size:11.5px;color:var(--primary);">นัดรับ: ${dateThai(o.due_date)}</div>` : ''}
          </td>
          <td>
            <strong>${escapeHtml(o.customer_name)}</strong>
            ${o.customer_phone ? `<div style="font-size:12px;color:var(--muted);">โทร ${escapeHtml(o.customer_phone)}</div>` : ''}
            ${o.school_name ? `<div style="font-size:12px;color:var(--primary);font-weight:600;margin-top:2px;">🏫 ${escapeHtml(o.school_name)}</div>` : ''}
          </td>
          <td>${itemsHtml || '-'}</td>
          <td>
            ${o.storage_location ? `<div class="emb-loc-pill"><i data-lucide="map-pin" style="width:12px;height:12px;"></i> ${escapeHtml(o.storage_location)}</div>` : '<span style="font-size:12px;color:var(--muted);">ยังไม่ระบุจุดเก็บ</span>'}
            <div style="margin-top:4px;font-size:13px;">รวม <strong>${money(o.total_amount)}</strong> (${o.total_quantity} ตัว)</div>
            <div style="font-size:11.5px;color:${balance > 0 ? '#d97706' : '#10b981'};">
              ${balance > 0 ? `ค้างชำระ ${money(balance)}` : 'ชำระครบแล้ว'}
            </div>
          </td>
          <td>
            <select class="emb-status-select" data-emb-status-id="${o.id}" style="padding:6px 8px;border-radius:8px;font-size:12.5px;font-weight:600;">
              ${statusOptions}
            </select>
          </td>
          <td class="actions-cell">
            <button class="icon-button action-success" type="button" data-emb-line="${o.id}" title="คัดลอกข้อความแจ้งลูกค้าส่ง LINE"><i data-lucide="message-circle"></i></button>
            <a class="icon-button" href="./print.html?embroidery_tag_id=${o.id}" target="_blank" rel="noopener" title="พิมพ์สติกเกอร์ Tag ติดเสื้อ (QR)"><i data-lucide="tag"></i></a>
            <a class="icon-button action-print" href="./print.html?embroidery_id=${o.id}" target="_blank" rel="noopener" title="พิมพ์ใบรับผ้า/ใบแจ้งยอด"><i data-lucide="printer"></i></a>
            <button class="icon-button action-edit" type="button" data-emb-edit="${o.id}" title="ดู/แก้ไข"><i data-lucide="pencil"></i></button>
            ${state.user?.role === 'admin' ? `<button class="icon-button action-danger" type="button" data-emb-del="${o.id}" title="ลบออร์เดอร์"><i data-lucide="trash-2"></i></button>` : ''}
          </td>
        </tr>`;
    }).join('');

    table.dataset.loadedRows = JSON.stringify(rows);
    refreshIcons();
  } catch (err) {
    table.innerHTML = `<tr><td colspan="6" class="table-empty">${escapeHtml(err.message || 'โหลดข้อมูลไม่สำเร็จ')}</td></tr>`;
  }
}

function parseLevelMarks(text) {
  const raw = String(text || '').trim();
  if (!raw) return { hasStar: false, starQty: '', hasStripe: false, stripeQty: '', grade: '' };
  let hasStar = false;
  let starQty = '';
  let hasStripe = false;
  let stripeQty = '';
  const leftover = [];

  raw.split(/\s*·\s*/).forEach((part) => {
    const p = part.trim();
    if (!p) return;
    const starMatch = p.match(/^ดาว\s*(\d+)\s*(?:ดวง)?$/i);
    const stripeMatch = p.match(/^ขีด\s*(\d+)\s*(?:ขีด)?$/i);
    const gradeMatch = p.match(/^ชั้น\s*(.+)$/i);
    if (starMatch) {
      hasStar = true;
      starQty = starMatch[1];
    } else if (/^ดาว$/i.test(p)) {
      hasStar = true;
      starQty = '1';
    } else if (stripeMatch) {
      hasStripe = true;
      stripeQty = stripeMatch[1];
    } else if (/^ขีด$/i.test(p)) {
      hasStripe = true;
      stripeQty = '1';
    } else if (gradeMatch) {
      leftover.push(gradeMatch[1].trim());
    } else {
      leftover.push(p);
    }
  });

  return { hasStar, starQty, hasStripe, stripeQty, grade: leftover.join(' ') };
}

function serializeLevelMarks(card) {
  const parts = [];
  const starChecked = card.querySelector('.emb-f-star-check')?.checked;
  const starQty = Number(card.querySelector('.emb-f-star-qty')?.value || 0);
  if (starChecked) {
    parts.push(`ดาว ${starQty > 0 ? starQty : 1} ดวง`);
  }
  const stripeChecked = card.querySelector('.emb-f-stripe-check')?.checked;
  const stripeQty = Number(card.querySelector('.emb-f-stripe-qty')?.value || 0);
  if (stripeChecked) {
    parts.push(`ขีด ${stripeQty > 0 ? stripeQty : 1} ขีด`);
  }
  const grade = card.querySelector('.emb-f-grade')?.value.trim();
  if (grade) {
    parts.push(`ชั้น ${grade}`);
  }
  return parts.length ? parts.join(' · ') : null;
}

function renderSchoolAutocomplete(query = '') {
  const dropdown = $('#embroidery-school-dropdown');
  if (!dropdown) return;
  const q = String(query || '').trim().toLowerCase();
  const list = (state.embroiderySchools || []).filter((s) => !q || s.toLowerCase().includes(q)).slice(0, 12);
  if (!list.length) {
    dropdown.classList.add('hidden');
    dropdown.innerHTML = '';
    return;
  }
  dropdown.innerHTML = list.map((s) =>
    `<button type="button" class="emb-school-option" data-school-pick="${escapeHtml(s)}">🏫 <span>${escapeHtml(s)}</span></button>`
  ).join('');
  dropdown.classList.remove('hidden');
}

function getEmbroideryRates() {
  return {
    name_price: 40,
    abbr_price: 20,
    code_price: 0,
    star_price: 10,
    stripe_price: 10,
    crest_price: 50,
    remove_price: 20,
    ...(state.embroideryRates || {})
  };
}

function parseCodeAndAbbr(text) {
  const raw = String(text || '').trim();
  if (!raw) return { hasAbbr: false, abbr: '', hasCode: false, code: '' };
  let hasAbbr = false;
  let abbr = '';
  let hasCode = false;
  let code = '';
  raw.split(/\s*·\s*/).forEach((part) => {
    const p = part.trim();
    if (!p) return;
    const abbrMatch = p.match(/^ตัวย่อ\s*(.+)$/i);
    const codeMatch = p.match(/^รหัส\s*(.+)$/i);
    if (abbrMatch) {
      hasAbbr = true;
      abbr = abbrMatch[1].trim();
    } else if (codeMatch) {
      hasCode = true;
      code = codeMatch[1].trim();
    } else if (/^\d+$/.test(p)) {
      hasCode = true;
      code = p;
    } else {
      hasAbbr = true;
      abbr = p;
    }
  });
  return { hasAbbr, abbr, hasCode, code };
}

function serializeCodeAndAbbr(card) {
  const parts = [];
  if (card.querySelector('.emb-f-abbr-check')?.checked) {
    const abbr = card.querySelector('.emb-f-abbr')?.value.trim() || '';
    parts.push(abbr ? `ตัวย่อ ${abbr}` : 'ตัวย่อ รร.');
  }
  if (card.querySelector('.emb-f-code-check')?.checked) {
    const code = card.querySelector('.emb-f-code')?.value.trim() || '';
    if (code) parts.push(`รหัส ${code}`);
  }
  return parts.length ? parts.join(' · ') : null;
}

function parseNotesAndRemove(text) {
  const raw = String(text || '').trim();
  if (!raw) return { hasRemove: false, note: '' };
  let hasRemove = false;
  const rest = [];
  raw.split(/\s*·\s*/).forEach((part) => {
    const p = part.trim();
    if (!p) return;
    if (/^เลาะ(ชื่อเก่า|ปักเก่า|จุดเก่า)(\+ปักใหม่)?$/i.test(p)) {
      hasRemove = true;
    } else {
      rest.push(p);
    }
  });
  return { hasRemove, note: rest.join(' · ') };
}

function serializeNotesAndRemove(card) {
  const parts = [];
  if (card.querySelector('.emb-f-remove-check')?.checked) {
    parts.push('เลาะปักเก่า');
  }
  const extra = card.querySelector('.emb-f-notes')?.value.trim();
  if (extra) parts.push(extra);
  return parts.length ? parts.join(' · ') : null;
}

function serializeCrest(card) {
  if (!card.querySelector('.emb-f-crest-check')?.checked) return null;
  const detail = card.querySelector('.emb-f-crest')?.value.trim();
  return detail || 'ปักตราโรงเรียน';
}

function updateCardAutoPricing(card, { allowOverwritePrice = true } = {}) {
  const rates = getEmbroideryRates();
  const tasks = [];
  let autoPrice = 0;

  const setTileActive = (sel, active) => {
    card.querySelector(sel)?.closest('.emb-task-tile')?.classList.toggle('is-active', Boolean(active));
  };

  const nameCheck = card.querySelector('.emb-f-name-check')?.checked;
  const nameVal = card.querySelector('.emb-f-name')?.value.trim() || '';
  setTileActive('.emb-f-name-check', nameCheck);
  if (nameCheck) {
    autoPrice += Number(rates.name_price || 0);
    tasks.push(`ปักชื่อ${nameVal ? ` "${nameVal}"` : ''} (${rates.name_price}฿)`);
  }

  const abbrCheck = card.querySelector('.emb-f-abbr-check')?.checked;
  const abbrVal = card.querySelector('.emb-f-abbr')?.value.trim() || '';
  setTileActive('.emb-f-abbr-check', abbrCheck);
  if (abbrCheck) {
    autoPrice += Number(rates.abbr_price || 0);
    tasks.push(`ตัวย่อ${abbrVal ? ` "${abbrVal}"` : ''} (${rates.abbr_price}฿)`);
  }

  const codeCheck = card.querySelector('.emb-f-code-check')?.checked;
  const codeVal = card.querySelector('.emb-f-code')?.value.trim() || '';
  setTileActive('.emb-f-code-check', codeCheck);
  if (codeCheck) {
    autoPrice += Number(rates.code_price || 0);
    tasks.push(`รหัส${codeVal ? ` ${codeVal}` : ''}${rates.code_price > 0 ? ` (${rates.code_price}฿)` : ' (ฟรี)'}`);
  }

  const crestCheck = card.querySelector('.emb-f-crest-check')?.checked;
  const crestVal = card.querySelector('.emb-f-crest')?.value.trim() || '';
  setTileActive('.emb-f-crest-check', crestCheck);
  if (crestCheck) {
    autoPrice += Number(rates.crest_price || 0);
    tasks.push(`ปักตรา${crestVal && crestVal !== 'ปักตราโรงเรียน' ? ` (${crestVal})` : ''} (${rates.crest_price}฿)`);
  }

  const starCheck = card.querySelector('.emb-f-star-check')?.checked;
  const starQty = Math.max(1, Number.parseInt(card.querySelector('.emb-f-star-qty')?.value || 1, 10) || 1);
  setTileActive('.emb-f-star-check', starCheck);
  if (starCheck) {
    const sub = starQty * Number(rates.star_price || 0);
    autoPrice += sub;
    tasks.push(`ดาว ${starQty} ดวง (${sub}฿)`);
  }

  const stripeCheck = card.querySelector('.emb-f-stripe-check')?.checked;
  const stripeQty = Math.max(1, Number.parseInt(card.querySelector('.emb-f-stripe-qty')?.value || 1, 10) || 1);
  setTileActive('.emb-f-stripe-check', stripeCheck);
  if (stripeCheck) {
    const sub = stripeQty * Number(rates.stripe_price || 0);
    autoPrice += sub;
    tasks.push(`ขีด ${stripeQty} ขีด (${sub}฿)`);
  }

  const removeCheck = card.querySelector('.emb-f-remove-check')?.checked;
  setTileActive('.emb-f-remove-check', removeCheck);
  if (removeCheck) {
    autoPrice += Number(rates.remove_price || 0);
    tasks.push(`เลาะเก่า (${rates.remove_price}฿)`);
  }

  const gradeVal = card.querySelector('.emb-f-grade')?.value.trim() || '';
  setTileActive('.emb-f-grade', Boolean(gradeVal));

  card.dataset.autoPrice = String(autoPrice);

  const priceInput = card.querySelector('.emb-f-price');
  const isManual = card.dataset.manualPrice === '1';
  if (priceInput && allowOverwritePrice && !isManual) {
    priceInput.value = autoPrice;
  }

  const summaryEl = card.querySelector('.emb-live-summary-text');
  const resetBtn = card.querySelector('.emb-auto-reset-btn');
  if (summaryEl) {
    summaryEl.innerHTML = tasks.length
      ? `✨ <strong>สิ่งที่ทำกับเสื้อตัวนี้:</strong> ${escapeHtml(tasks.join(' + '))} ➔ <strong>${autoPrice}฿/ตัว</strong>`
      : '💡 กรอกหรือติ๊กจุดที่ต้องการทำด้านบน ระบบจะรู้และคำนวณราคาต่อตัวให้อัตโนมัติทันที';
  }
  if (resetBtn) {
    const currentPrice = Number(priceInput?.value || 0);
    resetBtn.classList.toggle('hidden', !isManual || currentPrice === autoPrice);
    resetBtn.textContent = `ใช้ราคาตามจุด (${autoPrice}฿)`;
  }
}

function addEmbroideryItemRow(item = {}) {
  const container = $('#embroidery-items-container');
  if (!container) return;
  const idx = container.children.length + 1;
  const rates = getEmbroideryRates();
  const marks = parseLevelMarks(item.level_marks);
  const codeAbbr = parseCodeAndAbbr(item.student_code);
  const notesParsed = parseNotesAndRemove(item.notes);

  const isExistingRecord = Boolean(
    item.embroidery_name || item.student_code || item.level_marks || item.school_crest || item.notes || item.unit_price !== undefined
  );
  const hasName = isExistingRecord ? Boolean(item.embroidery_name && String(item.embroidery_name).trim()) : false;
  const hasCrest = Boolean(item.school_crest && String(item.school_crest).trim());
  const crestText = hasCrest && item.school_crest !== 'ปักตราโรงเรียน' ? item.school_crest : '';

  const div = document.createElement('div');
  div.className = 'emb-item-card';
  div.innerHTML = `
    <div class="emb-item-head">
      <span class="emb-item-title">รายการเสื้อ #${idx}</span>
      <button type="button" class="icon-button action-danger" data-emb-remove-row title="ลบรายการเสื้อนี้" style="width:32px;height:32px;"><i data-lucide="trash-2"></i></button>
    </div>

    <div class="form-grid-4">
      <label>ชนิดเสื้อ *
        <select class="emb-f-type">
          <option value="เสื้อนักเรียนชาย">เสื้อนักเรียนชาย</option>
          <option value="เสื้อนักเรียนหญิง">เสื้อนักเรียนหญิง</option>
          <option value="เสื้อพละ">เสื้อพละ</option>
          <option value="กางเกง/กระโปรง">กางเกง/กระโปรง</option>
          <option value="เสื้อลูกเสือ/เนตรนารี">เสื้อลูกเสือ/เนตรนารี</option>
          <option value="อื่นๆ">อื่นๆ</option>
        </select>
      </label>
      <label>ไซส์ / ยี่ห้อ (ช่วยแยกเสื้อ)
        <input class="emb-f-size" placeholder="เช่น เบอร์ 42 / ตราสมอ" value="${escapeHtml(item.garment_size || '')}">
      </label>
      <label>สีไหมปัก *
        <input class="emb-f-thread" list="emb-thread-datalist" placeholder="น้ำเงินเข้ม, แดง..." value="${escapeHtml(item.thread_color || 'น้ำเงินเข้ม')}" required>
      </label>
      <label>ฟอนต์
        <select class="emb-f-font">
          <option value="มาตรฐานกระทรวงฯ">มาตรฐานกระทรวงฯ</option>
          <option value="ฟอนต์เฉพาะโรงเรียน">ฟอนต์เฉพาะโรงเรียน</option>
          <option value="ฟอนต์ไทยตัวเหลี่ยม">ฟอนต์ไทยตัวเหลี่ยม</option>
          <option value="ภาษาอังกฤษ">ภาษาอังกฤษ</option>
        </select>
      </label>
    </div>

    <div class="emb-task-section-label">
      <span>👇 เลือกหรือกรอกสิ่งที่ทำกับเสื้อตัวนี้ (ระบบบวกคำนวณราคาให้อัตโนมัติ)</span>
    </div>

    <div class="emb-tasks-grid">
      <div class="emb-task-tile ${hasName ? 'is-active' : ''}">
        <div class="emb-task-head">
          <label class="emb-task-check"><input type="checkbox" class="emb-f-name-check" ${hasName ? 'checked' : ''}> 📝 ปักชื่อ - นามสกุล</label>
          <span class="emb-rate-tag">+${rates.name_price}฿</span>
        </div>
        <input class="emb-f-name" placeholder="พิมพ์ชื่อ-นามสกุล (พิมพ์ปุ๊บคิดเงินอัตโนมัติ)" value="${escapeHtml(item.embroidery_name || '')}">
      </div>

      <div class="emb-task-tile ${codeAbbr.hasAbbr ? 'is-active' : ''}">
        <div class="emb-task-head">
          <label class="emb-task-check"><input type="checkbox" class="emb-f-abbr-check" ${codeAbbr.hasAbbr ? 'checked' : ''}> 🏫 ปักอักษรย่อ รร.</label>
          <span class="emb-rate-tag">+${rates.abbr_price}฿</span>
        </div>
        <input class="emb-f-abbr" placeholder="เช่น ท.บ., อ.ก. (ถ้าปัก)" value="${escapeHtml(codeAbbr.abbr)}">
      </div>

      <div class="emb-task-tile ${codeAbbr.hasCode ? 'is-active' : ''}">
        <div class="emb-task-head">
          <label class="emb-task-check"><input type="checkbox" class="emb-f-code-check" ${codeAbbr.hasCode ? 'checked' : ''}> 🔢 ปักรหัสประจำตัว</label>
          <span class="emb-rate-tag">${rates.code_price > 0 ? `+${rates.code_price}฿` : 'ฟรี'}</span>
        </div>
        <input class="emb-f-code" placeholder="เช่น 4569 (ถ้าปัก)" value="${escapeHtml(codeAbbr.code)}">
      </div>

      <div class="emb-task-tile ${hasCrest ? 'is-active' : ''}">
        <div class="emb-task-head">
          <label class="emb-task-check"><input type="checkbox" class="emb-f-crest-check" ${hasCrest ? 'checked' : ''}> 🛡️ ปักตราโรงเรียน (อกซ้าย)</label>
          <span class="emb-rate-tag">+${rates.crest_price}฿</span>
        </div>
        <input class="emb-f-crest" placeholder="ระบุรายละเอียดตรา (ไม่บังคับ)" value="${escapeHtml(crestText)}">
      </div>

      <div class="emb-task-tile ${marks.hasStar ? 'is-active' : ''}">
        <div class="emb-task-head">
          <label class="emb-task-check"><input type="checkbox" class="emb-f-star-check" ${marks.hasStar ? 'checked' : ''}> ⭐ ปักดาว</label>
          <span class="emb-rate-tag">+${rates.star_price}฿ / ดวง</span>
        </div>
        <div class="emb-task-inline">
          <input type="number" class="emb-f-star-qty" min="1" step="1" placeholder="จำนวน" value="${escapeHtml(marks.starQty)}" ${marks.hasStar ? '' : 'disabled'}>
          <small style="color:var(--muted);">ดวง</small>
        </div>
      </div>

      <div class="emb-task-tile ${marks.hasStripe ? 'is-active' : ''}">
        <div class="emb-task-head">
          <label class="emb-task-check"><input type="checkbox" class="emb-f-stripe-check" ${marks.hasStripe ? 'checked' : ''}> ➖ ปักขีด</label>
          <span class="emb-rate-tag">+${rates.stripe_price}฿ / ขีด</span>
        </div>
        <div class="emb-task-inline">
          <input type="number" class="emb-f-stripe-qty" min="1" step="1" placeholder="จำนวน" value="${escapeHtml(marks.stripeQty)}" ${marks.hasStripe ? '' : 'disabled'}>
          <small style="color:var(--muted);">ขีด</small>
        </div>
      </div>

      <div class="emb-task-tile ${notesParsed.hasRemove ? 'is-active' : ''}">
        <div class="emb-task-head">
          <label class="emb-task-check"><input type="checkbox" class="emb-f-remove-check" ${notesParsed.hasRemove ? 'checked' : ''}> ✂️ เลาะชื่อเก่า / จุดปักเดิม</label>
          <span class="emb-rate-tag">+${rates.remove_price}฿</span>
        </div>
        <small style="color:var(--muted);font-size:12px;">ติ๊กเมื่อต้องเลาะด้ายเก่าออกก่อนปักใหม่</small>
      </div>

      <div class="emb-task-tile ${marks.grade ? 'is-active' : ''}">
        <div class="emb-task-head">
          <span style="font-size:13.5px;font-weight:700;">🎓 ระดับชั้น (โน้ตช่วยเช็ค)</span>
          <span class="emb-rate-tag">อ้างอิง</span>
        </div>
        <input type="text" class="emb-f-grade" placeholder="เช่น ป.4, ม.2, อ.3" value="${escapeHtml(marks.grade)}">
      </div>
    </div>

    <div class="emb-live-summary">
      <span class="emb-live-summary-text"></span>
      <button type="button" class="emb-auto-reset-btn hidden" data-emb-reset-auto>ใช้ราคาตามจุด</button>
    </div>

    <div class="form-grid-4">
      <label>จำนวนเสื้อรูปแบบนี้ (ตัว) *
        <input class="emb-f-qty" type="number" min="1" step="1" value="${Number(item.quantity || 1)}" required>
      </label>
      <label>ค่าปักต่อตัว (คำนวณอัตโนมัติ) *
        <input class="emb-f-price" type="number" min="0" step="0.01" value="${Number(item.unit_price ?? 0)}" required>
      </label>
      <label>รวมรายการนี้ (บาท)
        <input class="emb-f-total" type="number" readonly value="0.00">
      </label>
      <label>หมายเหตุอื่นๆ
        <input class="emb-f-notes" placeholder="เช่น ด่วน, ปักสูงกว่ากระเป๋า" value="${escapeHtml(notesParsed.note)}">
      </label>
    </div>
  `;

  if (item.garment_type) div.querySelector('.emb-f-type').value = item.garment_type;
  if (item.font_style) div.querySelector('.emb-f-font').value = item.font_style;

  // ถ้าเปิดแก้ไขรายการเก่าที่เคยกรอกราคาไว้เอง ให้เช็คว่าตรงกับสูตรอัตโนมัติหรือไม่
  updateCardAutoPricing(div, { allowOverwritePrice: !isExistingRecord });
  if (isExistingRecord && item.unit_price !== undefined) {
    const autoP = Number(div.dataset.autoPrice || 0);
    if (Number(item.unit_price) !== autoP) {
      div.dataset.manualPrice = '1';
      div.querySelector('.emb-f-price').value = Number(item.unit_price);
      updateCardAutoPricing(div, { allowOverwritePrice: false });
    }
  }

  container.appendChild(div);
  refreshIcons();
  recalcEmbroideryTotals();
}

function recalcEmbroideryTotals() {
  const rows = $$('#embroidery-items-container .emb-item-card');
  let totalQty = 0;
  let totalAmt = 0;
  rows.forEach((row, idx) => {
    const title = row.querySelector('.emb-item-title');
    if (title) title.textContent = `รายการเสื้อ #${idx + 1}`;
    const qty = Math.max(1, Number.parseInt(row.querySelector('.emb-f-qty')?.value || 1, 10) || 1);
    const price = Math.max(0, Number(row.querySelector('.emb-f-price')?.value || 0) || 0);
    const lineTotal = qty * price;
    const totalEl = row.querySelector('.emb-f-total');
    if (totalEl) totalEl.value = lineTotal.toFixed(2);
    totalQty += qty;
    totalAmt += lineTotal;
  });
  if ($('#embroidery-total-qty-label')) $('#embroidery-total-qty-label').textContent = totalQty;
  if ($('#embroidery-total-amount')) $('#embroidery-total-amount').value = totalAmt.toFixed(2);
  const deposit = Math.max(0, Number($('#embroidery-deposit-amount')?.value || 0) || 0);
  const balance = Math.max(0, totalAmt - deposit);
  if ($('#embroidery-balance-amount')) $('#embroidery-balance-amount').value = balance.toFixed(2);
}

async function openEmbroideryModal(editId = null) {
  const modal = $('#embroidery-modal');
  if (!modal) return;
  $('#embroidery-form-error')?.classList.add('hidden');
  $('#embroidery-edit-id').value = editId || '';
  $('#embroidery-items-container').innerHTML = '';

  if (!document.getElementById('emb-thread-datalist')) {
    const dl = document.createElement('datalist');
    dl.id = 'emb-thread-datalist';
    dl.innerHTML = ['น้ำเงินเข้ม', 'แดง', 'กรมท่า', 'ขาว', 'ดำ', 'เหลือง', 'เขียว', 'ทอง']
      .map((c) => `<option value="${c}"></option>`).join('');
    document.body.appendChild(dl);
  }

  if (editId) {
    $('#embroidery-modal-title').textContent = 'แก้ไขออร์เดอร์งานปักเสื้อ';
    try {
      await loadEmbroideryMeta();
      const res = await request(`/embroidery/${editId}`, { cache: 'no-store' });
      const o = res.data;
      await populateEmbroideryCustomerSelect(o.customer_id);
      $('#embroidery-school-name').value = o.school_name || '';
      $('#embroidery-storage-location').value = o.storage_location || '';
      $('#embroidery-order-date').value = o.order_date ? String(o.order_date).slice(0, 10) : today();
      $('#embroidery-due-date').value = o.due_date ? String(o.due_date).slice(0, 10) : '';
      $('#embroidery-status').value = o.status || 'RECEIVED';
      $('#embroidery-deposit-amount').value = Number(o.deposit_amount || 0);
      $('#embroidery-payment-method').value = o.payment_method || 'CASH';
      $('#embroidery-remarks').value = o.remarks || '';
      (o.items && o.items.length ? o.items : [{}]).forEach((it) => addEmbroideryItemRow(it));
    } catch (err) {
      showGlobalError(err);
      return;
    }
  } else {
    $('#embroidery-modal-title').textContent = 'รับงานปักเสื้อนักเรียน';
    await Promise.all([populateEmbroideryCustomerSelect(), loadEmbroideryMeta()]);
    $('#embroidery-school-name').value = '';
    $('#embroidery-storage-location').value = '';
    $('#embroidery-order-date').value = today();
    $('#embroidery-due-date').value = '';
    $('#embroidery-status').value = 'RECEIVED';
    $('#embroidery-deposit-amount').value = '0';
    $('#embroidery-payment-method').value = 'CASH';
    $('#embroidery-remarks').value = '';
    addEmbroideryItemRow({});
  }

  recalcEmbroideryTotals();
  modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  refreshIcons();
}

function closeEmbroideryModal() {
  $('#embroidery-modal')?.classList.add('hidden');
  document.body.style.overflow = '';
}

$('#open-embroidery-modal')?.addEventListener('click', () => openEmbroideryModal());
$$('[data-close-embroidery]').forEach((el) => el.addEventListener('click', closeEmbroideryModal));
$('#embroidery-add-item')?.addEventListener('click', () => addEmbroideryItemRow({}));
$('#embroidery-duplicate-last')?.addEventListener('click', () => {
  const cards = $$('#embroidery-items-container .emb-item-card');
  if (!cards.length) { addEmbroideryItemRow({}); return; }
  const last = cards[cards.length - 1];
  addEmbroideryItemRow({
    garment_type: last.querySelector('.emb-f-type')?.value,
    garment_size: last.querySelector('.emb-f-size')?.value,
    thread_color: last.querySelector('.emb-f-thread')?.value,
    font_style: last.querySelector('.emb-f-font')?.value,
    embroidery_name: last.querySelector('.emb-f-name-check')?.checked ? last.querySelector('.emb-f-name')?.value : '',
    student_code: serializeCodeAndAbbr(last),
    level_marks: serializeLevelMarks(last),
    school_crest: serializeCrest(last),
    quantity: last.querySelector('.emb-f-qty')?.value,
    unit_price: last.querySelector('.emb-f-price')?.value,
    notes: serializeNotesAndRemove(last)
  });
});

$('#embroidery-items-container')?.addEventListener('change', (e) => {
  const card = e.target.closest('.emb-item-card');
  if (!card) return;
  if (e.target.matches('.emb-f-star-check')) {
    const qtyInput = card.querySelector('.emb-f-star-qty');
    if (qtyInput) {
      qtyInput.disabled = !e.target.checked;
      if (e.target.checked && !qtyInput.value) qtyInput.value = '1';
      if (e.target.checked) qtyInput.focus();
    }
  }
  if (e.target.matches('.emb-f-stripe-check')) {
    const qtyInput = card.querySelector('.emb-f-stripe-qty');
    if (qtyInput) {
      qtyInput.disabled = !e.target.checked;
      if (e.target.checked && !qtyInput.value) qtyInput.value = '1';
      if (e.target.checked) qtyInput.focus();
    }
  }
  if (e.target.matches('.emb-f-name-check, .emb-f-abbr-check, .emb-f-code-check, .emb-f-crest-check, .emb-f-star-check, .emb-f-stripe-check, .emb-f-remove-check')) {
    updateCardAutoPricing(card);
    recalcEmbroideryTotals();
  }
});

$('#embroidery-school-name')?.addEventListener('focus', (e) => renderSchoolAutocomplete(e.target.value));
$('#embroidery-school-name')?.addEventListener('input', (e) => renderSchoolAutocomplete(e.target.value));
$('#embroidery-school-dropdown')?.addEventListener('mousedown', (e) => {
  const opt = e.target.closest('[data-school-pick]');
  if (!opt) return;
  e.preventDefault();
  $('#embroidery-school-name').value = opt.dataset.schoolPick;
  $('#embroidery-school-dropdown').classList.add('hidden');
});
$('#embroidery-school-name')?.addEventListener('blur', () => {
  setTimeout(() => $('#embroidery-school-dropdown')?.classList.add('hidden'), 150);
});

$('#embroidery-items-container')?.addEventListener('input', (e) => {
  const card = e.target.closest('.emb-item-card');
  if (!card) return;

  // พิมพ์ปุ๊บ ติ๊กให้เองอัตโนมัติ (ถ้าลบจนว่าง เอาติ๊กออกอัตโนมัติ)
  if (e.target.matches('.emb-f-name')) {
    const cb = card.querySelector('.emb-f-name-check');
    if (cb) cb.checked = Boolean(e.target.value.trim());
    updateCardAutoPricing(card);
    recalcEmbroideryTotals();
    return;
  }
  if (e.target.matches('.emb-f-abbr')) {
    const cb = card.querySelector('.emb-f-abbr-check');
    if (cb) cb.checked = Boolean(e.target.value.trim());
    updateCardAutoPricing(card);
    recalcEmbroideryTotals();
    return;
  }
  if (e.target.matches('.emb-f-code')) {
    const cb = card.querySelector('.emb-f-code-check');
    if (cb) cb.checked = Boolean(e.target.value.trim());
    updateCardAutoPricing(card);
    recalcEmbroideryTotals();
    return;
  }
  if (e.target.matches('.emb-f-crest')) {
    const cb = card.querySelector('.emb-f-crest-check');
    if (cb && e.target.value.trim()) cb.checked = true;
    updateCardAutoPricing(card);
    recalcEmbroideryTotals();
    return;
  }
  if (e.target.matches('.emb-f-star-qty, .emb-f-stripe-qty, .emb-f-grade')) {
    updateCardAutoPricing(card);
    recalcEmbroideryTotals();
    return;
  }
  if (e.target.matches('.emb-f-price')) {
    card.dataset.manualPrice = '1';
    updateCardAutoPricing(card, { allowOverwritePrice: false });
    recalcEmbroideryTotals();
    return;
  }
  if (e.target.matches('.emb-f-qty')) {
    recalcEmbroideryTotals();
  }
});
$('#embroidery-deposit-amount')?.addEventListener('input', recalcEmbroideryTotals);
$('#embroidery-pay-full')?.addEventListener('click', () => {
  $('#embroidery-deposit-amount').value = $('#embroidery-total-amount').value || 0;
  recalcEmbroideryTotals();
});
$('#embroidery-pay-half')?.addEventListener('click', () => {
  const total = Number($('#embroidery-total-amount').value || 0);
  $('#embroidery-deposit-amount').value = (total / 2).toFixed(2);
  recalcEmbroideryTotals();
});

$('#embroidery-items-container')?.addEventListener('click', (e) => {
  const removeBtn = e.target.closest('[data-emb-remove-row]');
  if (removeBtn) {
    const cards = $$('#embroidery-items-container .emb-item-card');
    if (cards.length <= 1) {
      showToast('ต้องมีรายการเสื้ออย่างน้อย 1 รายการ', 'warning');
      return;
    }
    removeBtn.closest('.emb-item-card')?.remove();
    recalcEmbroideryTotals();
    return;
  }
  const resetBtn = e.target.closest('[data-emb-reset-auto]');
  if (resetBtn) {
    const card = resetBtn.closest('.emb-item-card');
    if (!card) return;
    delete card.dataset.manualPrice;
    updateCardAutoPricing(card);
    recalcEmbroideryTotals();
  }
});

$('#embroidery-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const errBox = $('#embroidery-form-error');
  errBox?.classList.add('hidden');
  const editId = $('#embroidery-edit-id').value;

  const cards = $$('#embroidery-items-container .emb-item-card');
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    const anyTask = c.querySelector('.emb-f-name-check')?.checked
      || c.querySelector('.emb-f-abbr-check')?.checked
      || c.querySelector('.emb-f-code-check')?.checked
      || c.querySelector('.emb-f-crest-check')?.checked
      || c.querySelector('.emb-f-star-check')?.checked
      || c.querySelector('.emb-f-stripe-check')?.checked
      || c.querySelector('.emb-f-remove-check')?.checked
      || Boolean(c.querySelector('.emb-f-notes')?.value.trim());
    if (!anyTask) {
      if (errBox) {
        errBox.textContent = `รายการเสื้อ #${i + 1}: กรุณากรอกหรือติ๊กสิ่งที่ต้องการทำอย่างน้อย 1 จุด (เช่น ปักชื่อ, ตัวย่อ, ปักดาว หรือปักตรา)`;
        errBox.classList.remove('hidden');
      }
      return;
    }
  }

  const items = cards.map((card) => ({
    garment_type: card.querySelector('.emb-f-type')?.value || 'เสื้อนักเรียน',
    garment_size: card.querySelector('.emb-f-size')?.value.trim() || null,
    embroidery_name: card.querySelector('.emb-f-name-check')?.checked ? (card.querySelector('.emb-f-name')?.value.trim() || 'ปักชื่อ') : '',
    student_code: serializeCodeAndAbbr(card),
    level_marks: serializeLevelMarks(card),
    school_crest: serializeCrest(card),
    thread_color: card.querySelector('.emb-f-thread')?.value.trim() || 'น้ำเงินเข้ม',
    font_style: card.querySelector('.emb-f-font')?.value || 'มาตรฐานกระทรวงฯ',
    quantity: Number(card.querySelector('.emb-f-qty')?.value || 1),
    unit_price: Number(card.querySelector('.emb-f-price')?.value || 0),
    notes: serializeNotesAndRemove(card)
  }));

  const payload = {
    customer_id: Number($('#embroidery-customer-id').value),
    order_date: $('#embroidery-order-date').value || today(),
    due_date: $('#embroidery-due-date').value || null,
    school_name: $('#embroidery-school-name').value.trim() || null,
    storage_location: $('#embroidery-storage-location').value.trim() || null,
    status: $('#embroidery-status').value || 'RECEIVED',
    deposit_amount: Number($('#embroidery-deposit-amount').value || 0),
    payment_method: $('#embroidery-payment-method').value || 'CASH',
    remarks: $('#embroidery-remarks').value.trim() || null,
    items
  };

  try {
    let saved;
    if (editId) {
      const res = await request(`/embroidery/${editId}`, { method: 'PUT', body: JSON.stringify(payload) });
      saved = res.data;
      showToast('บันทึกการแก้ไขออร์เดอร์ปักเสื้อเรียบร้อย');
    } else {
      const res = await request('/embroidery', { method: 'POST', body: JSON.stringify(payload) });
      saved = res.data;
      showToast(`เปิดออร์เดอร์ ${saved.order_number} เรียบร้อยแล้ว`);
    }
    closeEmbroideryModal();
    await loadEmbroideryOrders();
    if (!editId && saved && confirm(`บันทึกออร์เดอร์ ${saved.order_number} สำเร็จ ต้องการพิมพ์ Tag สติกเกอร์ติดเสื้อเลยหรือไม่?`)) {
      window.open(`./print.html?embroidery_tag_id=${saved.id}`, '_blank', 'noopener');
    }
  } catch (err) {
    if (errBox) {
      errBox.textContent = err.message || 'บันทึกไม่สำเร็จ';
      errBox.classList.remove('hidden');
    }
  }
});

$('#embroidery-table')?.addEventListener('change', async (e) => {
  const select = e.target.closest('[data-emb-status-id]');
  if (!select) return;
  const id = select.dataset.embStatusId;
  const status = select.value;
  try {
    await request(`/embroidery/${id}`, { method: 'PUT', body: JSON.stringify({ status }) });
    showToast(`อัปเดตสถานะเป็น "${EMBROIDERY_STATUS_LABELS[status]?.label || status}" แล้ว`);
    await loadEmbroideryMeta();
  } catch (err) {
    showGlobalError(err);
    loadEmbroideryOrders();
  }
});

$('#embroidery-table')?.addEventListener('click', async (e) => {
  const lineBtn = e.target.closest('[data-emb-line]');
  if (lineBtn) {
    const rows = JSON.parse($('#embroidery-table').dataset.loadedRows || '[]');
    const order = rows.find((r) => String(r.id) === String(lineBtn.dataset.embLine));
    if (order) {
      const msg = buildEmbroideryLineMessage(order);
      try {
        await navigator.clipboard.writeText(msg);
        showToast('คัดลอกข้อความแจ้งลูกค้าแล้ว นำไปวางส่งใน LINE ได้เลย!');
      } catch {
        window.prompt('คัดลอกข้อความนี้ส่งให้ลูกค้าทาง LINE:', msg);
      }
    }
    return;
  }
  const editBtn = e.target.closest('[data-emb-edit]');
  if (editBtn) {
    openEmbroideryModal(Number(editBtn.dataset.embEdit));
    return;
  }
  const delBtn = e.target.closest('[data-emb-del]');
  if (delBtn) {
    if (!confirm('ยืนยันลบออร์เดอร์งานปักเสื้อนี้?')) return;
    try {
      await request(`/embroidery/${delBtn.dataset.embDel}`, { method: 'DELETE' });
      showToast('ลบออร์เดอร์เรียบร้อย');
      await loadEmbroideryOrders();
    } catch (err) {
      showGlobalError(err);
    }
  }
});

$('#embroidery-filter-button')?.addEventListener('click', () => loadEmbroideryOrders());
$('#embroidery-search')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') loadEmbroideryOrders(); });
$('#embroidery-status-filter')?.addEventListener('change', () => loadEmbroideryOrders());
$('#embroidery-school-filter')?.addEventListener('change', () => loadEmbroideryOrders());
$('#embroidery-thread-filter')?.addEventListener('change', () => loadEmbroideryOrders());

// ============================================================================
// Embroidery Rate Card Modal (ตั้งค่าเรทราคาปักต่อจุด)
// ============================================================================
async function openEmbroideryPresetsModal() {
  await loadEmbroideryMeta();
  const r = getEmbroideryRates();
  if ($('#rate-name-price')) $('#rate-name-price').value = r.name_price;
  if ($('#rate-abbr-price')) $('#rate-abbr-price').value = r.abbr_price;
  if ($('#rate-code-price')) $('#rate-code-price').value = r.code_price;
  if ($('#rate-crest-price')) $('#rate-crest-price').value = r.crest_price;
  if ($('#rate-star-price')) $('#rate-star-price').value = r.star_price;
  if ($('#rate-stripe-price')) $('#rate-stripe-price').value = r.stripe_price;
  if ($('#rate-remove-price')) $('#rate-remove-price').value = r.remove_price;
  $('#embroidery-presets-modal')?.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function closeEmbroideryPresetsModal() {
  $('#embroidery-presets-modal')?.classList.add('hidden');
  document.body.style.overflow = '';
}

$('#open-embroidery-presets')?.addEventListener('click', openEmbroideryPresetsModal);
$$('[data-close-emb-presets]').forEach((el) => el.addEventListener('click', closeEmbroideryPresetsModal));
$('#embroidery-presets-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const rates = {
    name_price: Number($('#rate-name-price')?.value || 0),
    abbr_price: Number($('#rate-abbr-price')?.value || 0),
    code_price: Number($('#rate-code-price')?.value || 0),
    crest_price: Number($('#rate-crest-price')?.value || 0),
    star_price: Number($('#rate-star-price')?.value || 0),
    stripe_price: Number($('#rate-stripe-price')?.value || 0),
    remove_price: Number($('#rate-remove-price')?.value || 0)
  };
  try {
    const res = await request('/embroidery/rates', {
      method: 'PUT',
      body: JSON.stringify({ rates })
    });
    state.embroideryRates = res.data;
    showToast('บันทึกเรทราคาปักต่อจุดเรียบร้อยแล้ว');
    closeEmbroideryPresetsModal();
  } catch (err) {
    showGlobalError(err);
  }
});
