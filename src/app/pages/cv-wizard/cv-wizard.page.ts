import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { API_BASE_URL } from '../../core/api.config';
import { AuthService } from '../../core/auth.service';

type Locale = 'es' | 'en';
type Localized = Record<Locale, string>;

interface Role {
  id: string;
  title: Localized;
  description: Localized;
  start: number;
  end: number | null;
  featured: boolean;
  open: boolean | null;
}

interface Company {
  id: string;
  name: string;
  logo: string;
  roles: Role[];
}

interface ParallelRole {
  id: string;
  title: string;
  start: number;
  end: number;
}

interface Draft {
  name: Localized;
  heading: Localized;
  recent: number | null;
  companies: Company[];
  parallel: ParallelRole[];
}

interface Catalog {
  sections: { _id: string; title: Localized; heading: Localized; openCompanyCount?: number }[];
  companies: { _id: string; name: string; logoUrl: string }[];
  positions: {
    _id: string; companyId: string; startYear: number; endYear: number | null;
    featured: boolean; expandByDefault: boolean | null;
    translations: Record<Locale, { title: string; description: string }>;
  }[];
}

const draftKey = 'xc-cv-wizard-draft-v1';
const steps = ['Encabezado', 'Trayectoria', 'Árbol del CV', 'Revisión'];
const currentYear = new Date().getFullYear();
const yearIsValid = (year: number) => Number.isInteger(year) && year >= 1900 && year <= 2100;
const periodIsValid = (start: number, end: number | null) =>
  yearIsValid(start) && (end === null || (yearIsValid(end) && end >= start));

function makeDraft(catalog: Catalog): Draft {
  const career = catalog.sections.find((section) => section._id === 'career');
  const tek = catalog.companies.find((company) => company.name.toLowerCase() === 'tekprovider');
  if (!career || !tek) throw new Error('Falta el CV o la empresa de ejemplo.');
  const roles = catalog.positions.filter((role) => role.companyId === tek._id).map((role): Role => ({
    id: role._id,
    title: { es: role.translations.es.title, en: role.translations.en.title },
    description: { es: role.translations.es.description, en: role.translations.en.description },
    start: role.startYear, end: role.endYear, featured: role.featured, open: role.expandByDefault,
  }));
  return {
    name: career.title, heading: career.heading, recent: career.openCompanyCount ?? 3,
    companies: [{ id: tek._id, name: tek.name, logo: tek.logoUrl, roles }],
    parallel: [],
  };
}

@Component({
  selector: 'app-cv-wizard',
  imports: [FormsModule, RouterLink],
  templateUrl: './cv-wizard.page.html',
  styleUrls: ['./cv-wizard.page.css', './cv-wizard-editor.css', './cv-wizard-preview.css'],
})
export class CvWizardPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  readonly steps = steps;
  readonly draft = signal<Draft | null>(null);
  readonly step = signal(0);
  readonly companyId = signal('');
  readonly locale = signal<Locale>('es');
  readonly theme = signal<'light' | 'dark'>('dark');
  readonly device = signal<'desktop' | 'mobile'>('desktop');
  readonly loading = signal(true);
  readonly error = signal('');
  readonly notice = signal('');
  readonly dirty = signal(false);
  private readonly hasSavedDraft = signal(false);
  readonly dragging = signal('');
  readonly dropTarget = signal('');
  readonly brokenLogos = signal(new Set<string>());

  readonly selectedCompany = computed<Company | undefined>(() => {
    const companies = this.draft()?.companies ?? [];
    return companies.find((company) => company.id === this.companyId()) ?? companies[0];
  });

  readonly previewCompanies = computed(() =>
    (this.draft()?.companies ?? []).map((company) => {
      const roles = [...company.roles].sort((a, b) => (b.end ?? Infinity) - (a.end ?? Infinity) || b.start - a.start);
      return { ...company, roles, start: Math.min(...roles.filter((role) => yearIsValid(role.start)).map((role) => role.start)) };
    }).sort((a, b) => {
      const end = (company: Company) => Math.max(...company.roles.map((role) => role.end ?? Infinity));
      return end(b) - end(a) || a.start - b.start;
    }),
  );

  readonly timeline = computed(() => {
    const draft = this.draft();
    const parallel = (draft?.parallel ?? []).slice(0, 3).filter((role) => yearIsValid(role.end) && periodIsValid(role.start, role.end));
    const roles = (draft?.companies.flatMap((company) => company.roles) ?? [])
      .filter((role) => periodIsValid(role.start, role.end));
    const from = Math.min(...parallel.map((role) => role.start), ...roles.map((role) => role.start));
    const to = Math.max(...parallel.map((role) => role.end), ...roles.map((role) => role.end ?? Math.max(role.start, currentYear)));
    const span = Math.max(1, to - from + 1);
    const markCount = Math.min(5, span);
    return {
      parallel: parallel.map((role) => ({
        ...role,
        left: 100 * (role.start - from) / span,
        width: 100 * (role.end - role.start + 1) / span,
      })),
      ticks: Number.isFinite(from) ? Array.from({ length: markCount }, (_, index) => {
        const offset = Math.round(index * (span - 1) / Math.max(1, markCount - 1));
        return { year: from + offset, percent: 100 * (offset + .5) / span };
      }) : [],
    };
  });

  readonly problems = computed(() => {
    const draft = this.draft();
    if (!draft) return [];
    const issues = [];
    if (![draft.name.es, draft.name.en, draft.heading.es, draft.heading.en].every((text) => text.trim())) {
      issues.push('Completa el nombre y el título en ES y EN.');
    }
    if (draft.companies.some((company) => !company.name.trim() || !company.roles.length ||
        company.roles.some((role) => !role.title.es.trim() || !periodIsValid(role.start, role.end)))) {
      issues.push('Completa la empresa, el nombre en español de cada puesto y sus fechas.');
    }
    if (draft.recent === null || !Number.isInteger(draft.recent) || draft.recent < 0 ||
        draft.parallel.some((role) => !role.title.trim() || !yearIsValid(role.end) || !periodIsValid(role.start, role.end))) {
      issues.push('Revisa el número de empresas abiertas y los nombres y años de los trabajos paralelos.');
    }
    return issues;
  });

  ngOnInit(): void {
    try {
      const raw = localStorage.getItem(draftKey);
      if (raw) {
        const saved = JSON.parse(raw) as { draft: Draft; step: number };
        this.draft.set(saved.draft);
        this.step.set(Math.min(steps.length - 1, Math.max(0, saved.step)));
        this.hasSavedDraft.set(true);
        this.notice.set('Borrador recuperado en este navegador.');
        this.loading.set(false);
        return;
      }
    } catch {
      // The example remains available when browser storage is unavailable.
    }
    void this.loadExample();
  }

  async loadExample(): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      const catalog = await firstValueFrom(this.http.get<Catalog>(API_BASE_URL + '/admin/portfolio/catalog', {
        headers: { Authorization: 'Bearer ' + (this.auth.getToken() ?? '') },
      }));
      this.draft.set(makeDraft(catalog));
      this.companyId.set('');
      this.step.set(0);
      this.dirty.set(this.hasSavedDraft());
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status === 401) {
        this.auth.logout();
        void this.router.navigateByUrl('/login');
      }
      this.error.set('No se pudo cargar el ejemplo de TekProvider.');
    } finally {
      this.loading.set(false);
    }
  }

  jumpTo(id: string): void {
    const heading = document.getElementById(id);
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: 'start' });
  }

  goToStep(index: number): void {
    this.step.set(index);
    requestAnimationFrame(() => {
      const heading = document.getElementById('cv-step-title');
      heading?.focus({ preventScroll: true });
      heading?.scrollIntoView({ block: 'nearest' });
    });
  }

  private update(change: (draft: Draft) => Draft): void {
    this.draft.update((draft) => draft ? change(draft) : draft);
    this.dirty.set(true);
    this.notice.set('');
  }

  updateHeading(field: 'name' | 'heading', locale: Locale, value: string): void {
    this.update((draft) => ({ ...draft, [field]: { ...draft[field], [locale]: value } }));
  }

  updateRecent(value: number | null): void {
    this.update((draft) => ({ ...draft, recent: value }));
  }

  addCompany(): void {
    const id = crypto.randomUUID();
    this.update((draft) => ({
      ...draft, companies: [...draft.companies, { id, name: '', logo: '', roles: [this.newRole()] }],
    }));
    this.companyId.set(id);
  }

  private newRole(): Role {
    return {
      id: crypto.randomUUID(), title: { es: '', en: '' }, description: { es: '', en: '' },
      start: currentYear, end: null, featured: false, open: null,
    };
  }

  private editCompany(id: string, change: (company: Company) => Company): void {
    this.update((draft) => ({
      ...draft, companies: draft.companies.map((company) => company.id === id ? change(company) : company),
    }));
  }

  renameCompany(id: string, name: string): void {
    this.editCompany(id, (company) => ({ ...company, name }));
  }

  addRole(companyId: string): void {
    this.editCompany(companyId, (company) => ({ ...company, roles: [...company.roles, this.newRole()] }));
  }

  editRole(companyId: string, roleId: string, patch: Partial<Role>): void {
    this.editCompany(companyId, (company) => ({
      ...company, roles: company.roles.map((role) => role.id === roleId ? { ...role, ...patch } : role),
    }));
  }

  addParallelExample(): void {
    const examples = [
      { id: 'perfumes', title: 'Reseñador de perfumes', start: 2020, end: 2026 },
      { id: 'doblaje', title: 'Actor de doblaje · DoblajeMX', start: 2019, end: 2022 },
      { id: 'cantante', title: 'Cantante', start: 2019, end: 2020 },
    ];
    this.update((draft) => ({
      ...draft, parallel: [...draft.parallel, ...examples.filter((example) =>
        !draft.parallel.some((role) => role.id === example.id))],
    }));
  }

  editParallel(id: string, patch: Partial<ParallelRole>): void {
    this.update((draft) => ({
      ...draft, parallel: draft.parallel.map((role) => role.id === id ? { ...role, ...patch } : role),
    }));
  }

  moveParallel(id: string, target: number): void {
    const current = this.draft()?.parallel ?? [];
    const from = current.findIndex((role) => role.id === id);
    if (from < 0 || target < 0 || target >= current.length || from === target) return;
    const ordered = [...current];
    const [role] = ordered.splice(from, 1);
    ordered.splice(target, 0, role);
    this.update((draft) => ({ ...draft, parallel: ordered }));
  }

  startDrag(event: DragEvent, id: string): void {
    this.dragging.set(id);
    event.dataTransfer?.setData('text/plain', id);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  }

  allowDrop(event: DragEvent, id: string): void {
    if (!this.dragging()) return;
    event.preventDefault();
    this.dropTarget.set(id);
  }

  drop(event: DragEvent, index: number): void {
    event.preventDefault();
    this.moveParallel(this.dragging(), index);
    this.endDrag();
  }

  endDrag(): void {
    this.dragging.set('');
    this.dropTarget.set('');
  }

  hideLogo(id: string): void {
    this.brokenLogos.update((ids) => new Set([...ids, id]));
  }

  saveDraft(): void {
    const draft = this.draft();
    if (!draft) return;
    try {
      localStorage.setItem(draftKey, JSON.stringify({ draft, step: this.step() }));
      this.dirty.set(false);
      this.hasSavedDraft.set(true);
      this.notice.set('Borrador guardado en este navegador.');
      this.error.set('');
    } catch {
      this.error.set('El navegador no pudo guardar el borrador. Puedes seguir usando la vista previa.');
    }
  }
}
