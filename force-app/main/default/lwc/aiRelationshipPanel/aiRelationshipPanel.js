import { LightningElement, api, wire, track } from 'lwc';
import { getRecord } from 'lightning/uiRecordApi';
import { createRecord } from 'lightning/uiRecordApi';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import NAME from '@salesforce/schema/Account.Name';
import GENAI_FIELD from '@salesforce/schema/Account.GenAI_Account_Insights__c';

const FIELDS = [NAME, GENAI_FIELD];

// Row action menus
const PROMO_ACTIONS = [
  { label: 'Create Proposal Task', name: 'create_task' },
  { label: 'Copy Pitch', name: 'copy_pitch' }
];
const VISIT_ACTIONS = [
  { label: 'Create Follow-up Task', name: 'follow_up' },
  { label: 'Schedule Revisit', name: 'revisit' }
];

export default class AiRelationshipPanel extends LightningElement {
  @api recordId;
  @track loaded = false;
  @track error;
  accountName = '';

  // UI helpers
  impactToClass(impact) {
    const t = (impact || '').toLowerCase();
    if (t.includes('high')) return 'chip chip--high';
    if (t.includes('medium')) return 'chip chip--med';
    return 'chip';
  }
  severityToClass(sev) {
    const s = (sev || '').toLowerCase();
    if (s.includes('high')) return 'chip chip--risk-high';
    if (s.includes('medium')) return 'chip chip--risk-med';
    return 'chip';
  }

  glossary = {
    fillRate: 'Fill Rate: % of requested units delivered on time and in full.',
    promoRoi: 'Promo ROI: Incremental gross profit / incremental promo spend.',
    osa: 'OSA (On-Shelf Availability): % of time items are available on shelf during store hours.',
    revenueYoY: 'Revenue YoY: Year-over-year revenue growth for this account.'
  };

  insights = {
    kpis: { fillRate: '—', promoRoi: '—', osa: '—', revenueYoY: '—' },
    sentiment: { score: 0.0, label: 'Unknown', trend: '—' },
    provenance: 'Insights fused from CRM and external sources using GenAI.',
    keyUpdates: [],
    nextBestActions: [],
    promotions: [],
    visits: [],
    aiVisitPlan: { comment: '', route: [] },
    assortmentAlerts: [],
    risks: [],
    stakeholders: [],
    marketNews: [],
    kpiSparklines: { fill: [], roi: [], osa: [], rev: [] },
    regions: []
  };

  filter = { region: 'All', range: '90d' };

  // Datatable columns
  promotionColumns = [
    { label: 'Promotion', fieldName: 'title', type: 'text', wrapText: true },
    { label: 'Window', fieldName: 'window', type: 'text' },
    { label: 'Expected Uplift', fieldName: 'expectedUplift', type: 'text' },
    { label: 'Status', fieldName: 'status', type: 'text' },
    { type: 'action', typeAttributes: { rowActions: PROMO_ACTIONS, menuAlignment: 'right' } }
  ];
  visitColumns = [
    { label: 'Store', fieldName: 'store', type: 'text' },
    { label: 'City', fieldName: 'city', type: 'text' },
    { label: 'Date', fieldName: 'date', type: 'text' },
    { label: 'Prep Notes', fieldName: 'prepNotes', type: 'text', wrapText: true },
    { label: 'Outcome', fieldName: 'outcomes', type: 'text', wrapText: true },
    { type: 'action', typeAttributes: { rowActions: VISIT_ACTIONS, menuAlignment: 'right' } }
  ];

  // Wire Account
  @wire(getRecord, { recordId: '$recordId', fields: FIELDS })
  wiredAccount({ error, data }) {
    if (data) {
      this.accountName = data.fields.Name.value;
      const raw = data.fields.GenAI_Account_Insights__c && data.fields.GenAI_Account_Insights__c.value;
      this.parseInsights(raw);
      this.loaded = true;
      this.error = undefined;
      requestAnimationFrame(() => this.renderSparklines());
    } else if (error) {
      this.error = 'Record load error';
      this.loaded = false;
      // eslint-disable-next-line no-console
      console.error(error);
    }
  }

  parseInsights(raw) {
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);

      const promos = (parsed.promotions || []).map((p, i) => ({ id: `${i}-${p.title}`, ...p }));
      const visits = (parsed.visits || []).map((v, i) => ({ key: `${i}-${v.store || 'store'}`, ...v }));
      const nbas = (parsed.nextBestActions || []).map(n => ({
        ...n,
        impactClass: this.impactToClass(n.impact)
      }));
      const risks = (parsed.risks || []).map(r => ({
        ...r,
        severityClass: this.severityToClass(r.severity)
      }));

      this.insights = {
        ...this.insights,
        ...parsed,
        promotions: promos,
        visits,
        nextBestActions: nbas,
        risks,
        kpis: { ...this.insights.kpis, ...(parsed.kpis || {}) },
        sentiment: { ...this.insights.sentiment, ...(parsed.sentiment || {}) },
        kpiSparklines: { ...this.insights.kpiSparklines, ...(parsed.kpiSparklines || {}) },
        regions: parsed.regions || ['All']
      };

      if (!this.filter.region || !this.insights.regions.includes(this.filter.region)) {
        this.filter.region = 'All';
      }
    } catch (e) {
      this.error = 'Invalid JSON in GenAI_Account_Insights__c';
      console.error('JSON parse error:', e);
    }
  }

  refresh() {
    this.loaded = false;
    setTimeout(() => { this.loaded = true; this.renderSparklines(); }, 80);
  }

  // ===== GETTERS =====
  get healthPercent() {
    const s = this.insights.sentiment.score;
    return typeof s === 'number' ? Math.round((s <= 1 ? s * 100 : s)) : 0;
  }
  get sentimentLabel() { return this.insights.sentiment.label || 'Unknown'; }
  get sentimentScore() {
    const s = this.insights.sentiment.score;
    return typeof s === 'number' ? `${(s <= 1 ? s * 100 : s).toFixed(0)}%` : (s || '—');
  }
  get sentimentTrend() { return this.insights.sentiment.trend || '—'; }
  get provenance() { return this.insights.provenance || ''; }

  get kpis() { return this.insights.kpis || {}; }

  get keyUpdates() { return this.insights.keyUpdates || []; }
  get noKeyUpdates() { return !this.keyUpdates.length; }
  get nextBestActions() { return this.insights.nextBestActions || []; }
  get promotions() { return this.insights.promotions || []; }
  get visits() { return this.insights.visits || []; }
  get aiVisitPlan() { return this.insights.aiVisitPlan || { route: [] }; }
  get hasAiVisitPlan() { return (this.aiVisitPlan.route || []).length > 0; }

  get assortmentAlerts() { return this.insights.assortmentAlerts || []; }
  get noAssortmentAlerts() { return !this.assortmentAlerts.length; }
  get risks() { return this.insights.risks || []; }
  get noRisks() { return !this.risks.length; }
  get stakeholders() { return this.insights.stakeholders || []; }
  get noStakeholders() { return !this.stakeholders.length; }
  get marketNews() { return this.insights.marketNews || []; }
  get noNews() { return !this.marketNews.length; }

  // Filters
  get regionOptions() {
    const regs = ['All', ...this.insights.regions.filter(r => r !== 'All')];
    return regs.map(r => ({ label: r, value: r }));
  }
  rangeOptions = [
    { label: '30d', value: '30d' },
    { label: '90d', value: '90d' },
    { label: 'YTD', value: 'ytd' }
  ];
  onRegionChange = (e) => { this.filter = { ...this.filter, region: e.detail.value }; };
  onRangeChange = (e) => { this.filter = { ...this.filter, range: e.detail.value }; };

  // ===== SPARKLINES =====
  renderSparklines() {
    const map = {
      fill: this.insights.kpiSparklines.fill || [],
      roi: this.insights.kpiSparklines.roi || [],
      osa: this.insights.kpiSparklines.osa || [],
      rev: this.insights.kpiSparklines.rev || []
    };
    [...this.template.querySelectorAll('.kpi__spark')].forEach(el => {
      const key = el.dataset.key;
      this.drawSparkline(el, map[key] || []);
    });
  }
  drawSparkline(container, data) {
    container.innerHTML = '';
    const w = 100, h = 24, pad = 2;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', w); svg.setAttribute('height', h);
    if (!data.length) { container.appendChild(svg); return; }
    const min = Math.min(...data), max = Math.max(...data);
    const scaleX = (i) => pad + (i * (w - pad * 2)) / (data.length - 1);
    const scaleY = (v) => h - pad - ((v - min) * (h - pad * 2)) / (max - min || 1);
    let d = '';
    data.forEach((v, i) => d += (i ? ' L ' : 'M ') + `${scaleX(i)} ${scaleY(v)}`);
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.5');
    svg.appendChild(path);
    container.appendChild(svg);
  }

  // ===== Row actions =====
  handlePromoRowAction(evt) {
    const { action, row } = evt.detail;
    if (action.name === 'create_task') {
      this.createTask(`Propose Promotion: ${row.title}`, `Window ${row.window}. Uplift ${row.expectedUplift}.`);
    } else if (action.name === 'copy_pitch') {
      const text = `Proposal: ${row.title} (${row.window}). Expected uplift ${row.expectedUplift}. Align to KIWI goals.`;
      this.copy(text);
    }
  }
  handleVisitRowAction(evt) {
    const { action, row } = evt.detail;
    if (action.name === 'follow_up') {
      this.createTask(`Follow-up: ${row.store}`, `Revisit outcomes: ${row.outcomes || '—'}`);
    } else if (action.name === 'revisit') {
      this.visitForm = { store: row.store, date: row.date, time: '09:00', purpose: 'Revisit & align actions' };
      this.visitModalOpen = true;
    }
  }

  // ===== Actions =====
  visitModalOpen = false;
  outreachModalOpen = false;
  promoModalOpen = false;
  execModalOpen = false;
  visitOptimizeOpen = false;

  visitForm = { store: '', date: '', time: '', purpose: 'Discuss facings & OSA' };
  promoForm = { title: '', notes: '' };
  outreachText = '';
  execNote = '';

  openVisitModal = () => {
    const first = this.visits[0];
    this.visitForm = { store: first?.store || '', date: first?.date || '', time: '09:00', purpose: 'Discuss facings & OSA' };
    this.visitModalOpen = true;
  };
  closeVisitModal = () => { this.visitModalOpen = false; };
  handleVisitChange = (e) => { this.visitForm = { ...this.visitForm, [e.target.name]: e.detail ? e.detail.value : e.target.value }; };
  get visitStoreOptions() {
    const uniq = [...new Set((this.visits || []).map(v => v.store).filter(Boolean))];
    return uniq.map(s => ({ label: s, value: s }));
  }

  get ringStyle() {
    // r must match CSS/SVG r (52). Circumference:
    const C = 2 * Math.PI * 52;
    const pct = Math.max(0, Math.min(100, this.healthPercent));
    const offset = C * (1 - pct / 100);
    // stroke-dasharray/offset drive the arc length
    return `stroke-dasharray:${C}px;stroke-dashoffset:${offset}px`;
  }

  async createVisitEvent() {
    try {
      const startDateTime = this.combineDateTime(this.visitForm.date, this.visitForm.time);
      const fields = { Subject: `Store Visit: ${this.visitForm.store}`, WhatId: this.recordId, StartDateTime: startDateTime, EndDateTime: this.addMinutes(startDateTime, 60), Location: this.visitForm.store, Description: this.visitForm.purpose };
      await createRecord({ apiName: 'Event', fields });
      this.toast('Event created', 'Store visit scheduled', 'success');
      this.closeVisitModal();
    } catch (e) { this.toast('Error', 'Could not create Event', 'error'); }
  }

  openOutreachModal = () => {
    const nba = this.nextBestActions?.[0]; const person = this.stakeholders?.[0]?.name || 'team';
    this.outreachText = `Hi ${person},\n\nFollowing up on ${nba?.title || 'our joint plan'}.\n\n${nba?.reason || 'We’ve identified a timely opportunity aligned to KIWI’s goals.'}\n\nProposed next step: 30-min call next week to align on scope and timeline.\n\nBest,\n[Your Name]`;
    this.outreachModalOpen = true;
  };
  closeOutreachModal = () => { this.outreachModalOpen = false; };
  async copyOutreach() { this.copy(this.outreachText); }

  openPromoModal = () => {
    const first = this.promotions?.[0];
    this.promoForm = { title: first?.title || '', notes: `Expected uplift ${first?.expectedUplift || ''}. Align with KIWI sustainability messaging.` };
    this.promoModalOpen = true;
  };
  closePromoModal = () => { this.promoModalOpen = false; };
  handlePromoChange = (e) => { this.promoForm = { ...this.promoForm, [e.target.name]: e.detail ? e.detail.value : e.target.value }; };
  async createPromoTask() { this.createTask(`Propose Promotion: ${this.promoForm.title}`, this.promoForm.notes); this.closePromoModal(); }

  openExecModal = () => { this.execNote = 'Executive touchpoint: share ROI snapshot & packaging pilot results.'; this.execModalOpen = true; };
  closeExecModal = () => { this.execModalOpen = false; };
  handleExecChange = (e) => { this.execNote = e.detail ? e.detail.value : e.target.value; };
  async createExecTask() { this.createTask('Executive Update', this.execNote); this.closeExecModal(); }

  // AI Visit Optimization
  openVisitOptimize = () => { this.visitOptimizeOpen = true; };
  closeVisitOptimize = () => { this.visitOptimizeOpen = false; };

  async createEventsFromPlan() {
    const plan = this.aiVisitPlan.route || [];
    if (!plan.length) { this.toast('No plan', 'AI plan is empty', 'warning'); return; }
    try {
      for (const stop of plan) {
        const start = this.combineDateTime(stop.date, stop.arrive);
        await createRecord({
          apiName: 'Event',
          fields: {
            Subject: `Store Visit (AI): ${stop.store}`,
            WhatId: this.recordId,
            StartDateTime: start,
            EndDateTime: this.addMinutes(start, stop.durationMins || 60),
            Location: `${stop.store} · ${stop.city}`,
            Description: `AI priority ${stop.priority}. Reason: ${stop.reason}`
          }
        });
      }
      this.toast('Events created', 'AI route scheduled', 'success');
      this.closeVisitOptimize();
    } catch (e) {
      this.toast('Error', 'Could not create events from plan', 'error');
    }
  }

  // primitives
  combineDateTime(dateStr, timeStr) { const dt = new Date(`${dateStr}T${timeStr}:00`); return dt.toISOString(); }
  addMinutes(iso, mins) { const dt = new Date(iso); dt.setMinutes(dt.getMinutes() + mins); return dt.toISOString(); }
  async createTask(subject, description) {
    try { await createRecord({ apiName: 'Task', fields: { Subject: subject, WhatId: this.recordId, Priority: 'Normal', Status: 'Not Started', Description: description } });
      this.toast('Task created', subject, 'success'); }
    catch (e) { this.toast('Error', 'Could not create Task', 'error'); }
  }
  async copy(text) {
    try { await navigator.clipboard.writeText(text); this.toast('Copied', 'Text copied to clipboard', 'success'); }
    catch (e) { this.toast('Clipboard blocked', 'Select and copy manually', 'warning'); }
  }
  toast(title, message, variant) { this.dispatchEvent(new ShowToastEvent({ title, message, variant })); }
}