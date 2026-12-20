import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { API_BASE_URL, LOCAL_PORTFOLIO, PORTFOLIO_SITE_URL } from '../../core/api.config';
import { AuthService } from '../../core/auth.service';
import { LocalAdminTheme } from '../../core/local-admin-theme';

type Locale = 'es' | 'en';
type Localized<T> = Record<Locale, T>;
type Editor = 'page' | 'section' | 'company' | 'position' | 'project';
interface Translation {
  title: string;
  description: string;
  tags: string[];
  isPublished: boolean;
}
interface Section {
  _id: string; pageId: string; kind: 'experience' | 'projects'; title: Localized<string>;
  heading: Localized<string>; sidebar?: Localized<string>; footer?: Localized<string>; isPublished: boolean; order: number;
  openCompanyCount?: number;
}
interface Company { _id: string; sectionId: string; name: string; logoUrl: string; website: Localized<string> }
interface Position {
  _id: string; companyId: string; startYear: number; endYear: number | null; featured: boolean;
  expandByDefault: boolean | null; parallelOrder: number | null; translations: Localized<Translation>;
}
interface CardAppearance { accent: string; tint: string }
const initialAppearance: CardAppearance = { accent: '#00c2c7', tint: '#5f6f52' };
const cardColor = /^#[a-f0-9]{6}$/i;

interface Project {
  _id: string; sectionId: string; logoUrl: string;
  appearance?: CardAppearance;
  translations: Localized<Translation & { category: string; url: string }>;
}
interface PageSettings {
  _id: string;
  title: Localized<string>;
  eyebrow: Localized<string>;
  heading: Localized<string>;
  description: Localized<string>;
}
interface Catalog {
  pages: PageSettings[];
  sections: Section[];
  companies: Company[];
  positions: Position[];
  projects: Project[];
}

@Component({
  selector: 'app-local-portfolio',
  imports: [ReactiveFormsModule, RouterLink],
  templateUrl: './local-portfolio.page.html',
  styleUrls: ['./local-portfolio-navigation.css', './local-portfolio.page.css', './local-portfolio-content.css', './local-portfolio-projects.css', './local-portfolio-editor.css'],
})
export class LocalPortfolioPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly forms = inject(FormBuilder);
  private readonly endpoint = API_BASE_URL + '/admin/portfolio';

  readonly theme = inject(LocalAdminTheme);
  readonly localPortfolio = LOCAL_PORTFOLIO;

  readonly catalog = signal<Catalog | null>(null);
  readonly pageId = signal('professional');
  readonly sectionId = signal('career');
  readonly locale = signal<Locale>('es');
  readonly companyId = signal('');
  readonly editor = signal<Editor | null>(null);
  readonly editingId = signal('');
  readonly isSaving = signal(false);
  readonly status = signal('');
  readonly error = signal('');

  readonly pageSettings = computed(() => this.catalog()?.pages.find((page) => page._id === this.pageId()));
  readonly sections = computed(() => this.catalog()?.sections.filter((section) => section.pageId === this.pageId()) ?? []);
  readonly section = computed(() => this.sections().find((section) => section._id === this.sectionId()));
  readonly companies = computed(() => this.catalog()?.companies.filter((company) => company.sectionId === this.sectionId()) ?? []);
  readonly company = computed(() => this.companies().find((company) => company._id === this.companyId()));
  readonly positions = computed(() => this.catalog()?.positions.filter((position) => position.companyId === this.companyId()) ?? []);
  readonly projects = computed(() => this.catalog()?.projects.filter((project) => project.sectionId === this.sectionId()) ?? []);
  readonly destinations = computed(() => this.catalog()?.sections.filter((section) => section.kind === 'projects') ?? []);
  readonly savedProjectAppearance = computed(() =>
    this.projects().find((project) => project._id === this.editingId())?.appearance,
  );

  readonly publicPageUrl = computed(() => {
    const path = this.pageId() === 'personal' ? '/PersonalPortfolio' : '/ProfessionalPortfolio';
    const url = PORTFOLIO_SITE_URL + path;
    return this.sectionId() ? url + '?section=' + encodeURIComponent(this.sectionId()) : url;
  });

  readonly editingFixedCv = computed(() =>
    this.sections().some((section) => section._id === this.editingId() && section.kind === 'experience'),
  );
  readonly pageForm = this.forms.nonNullable.group({
    titleEs: ['', Validators.required], titleEn: ['', Validators.required],
    eyebrowEs: [''], eyebrowEn: [''],
    headingEs: ['', Validators.required], headingEn: ['', Validators.required],
    descriptionEs: [''], descriptionEn: [''],
  });
  readonly sectionForm = this.forms.nonNullable.group({
    titleEs: ['', Validators.required], titleEn: ['', Validators.required],
    headingEs: ['', Validators.required], headingEn: ['', Validators.required],
    sidebarEs: [''], sidebarEn: [''], footerEs: [''], footerEn: [''],
    openCompanyCount: [3, [Validators.required, Validators.min(0), Validators.pattern(/^\d+$/)]],
    order: [10, [Validators.required, Validators.min(0)]], isPublished: [false],
  });
  readonly companyForm = this.forms.nonNullable.group({
    name: ['', Validators.required], logoUrl: [''], websiteEs: [''], websiteEn: [''],
  });
  readonly positionForm = this.forms.nonNullable.group({
    title: ['', Validators.required],
    description: [''],
    tags: [''],
    startYear: [new Date().getFullYear(), [Validators.required, Validators.min(1000), Validators.max(9999)]],
    endYear: this.forms.control<number | null>(null),
    featured: [false],
    expandByDefault: this.forms.control<boolean | null>(null),
    parallelOrder: this.forms.control<number | null>(null, [Validators.min(1), Validators.pattern(/^\d+$/)]),
    isPublished: [false],
  });
  readonly projectForm = this.forms.nonNullable.group({
    title: ['', Validators.required], category: [''], description: [''], tags: [''],
    logoUrl: [''], url: [''], isPublished: [false],
  });
  readonly destination = this.forms.nonNullable.control('');
  readonly appearanceForm = this.forms.nonNullable.group({
    accent: [initialAppearance.accent, Validators.pattern(cardColor)],
    tint: [initialAppearance.tint, Validators.pattern(cardColor)],
  });

  async ngOnInit(): Promise<void> {
    try {
      await this.refresh();
      this.selectSection(this.sections()[0]?._id ?? '');
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status === 401) {
        this.logout();
      } else {
        this.error.set('No se pudo cargar la copia local.');
      }
    }
  }

  selectPage(id: string): void {
    if (!this.canLeaveEditor()) return;
    this.pageId.set(id);
    this.activateSection(this.sections()[0]?._id ?? '');
  }

  selectSection(id: string): void {
    if (this.canLeaveEditor()) this.activateSection(id);
  }

  private activateSection(id: string): void {
    this.sectionId.set(id);
    this.companyId.set('');
    this.closeEditor();
  }

  selectCompany(id: string): void {
    if (!this.canLeaveEditor()) return;
    this.companyId.set(id);
    this.closeEditor();
  }


  initials(name: string): string {
    return name.trim().split(/\s+/).map((part) => part[0] ?? '').slice(0, 2).join('').toUpperCase() || '–';
  }

  requestClose(): void {
    if (this.canLeaveEditor()) this.closeEditor();
  }

  private canLeaveEditor(): boolean {
    return !this.isSaving() && this.confirmDiscard();
  }

  private confirmDiscard(): boolean {
    const forms = {
      page: [this.pageForm], section: [this.sectionForm], company: [this.companyForm],
      position: [this.positionForm], project: [this.projectForm, this.appearanceForm],
    };
    const editor = this.editor();
    return !editor || !forms[editor].some((form) => form.dirty) ||
      window.confirm('Hay cambios sin guardar. ¿Quieres descartarlos?');
  }

  selectLocale(locale: Locale): void {
    if (locale === this.locale() || this.isSaving()) return;
    const editor = this.editor();
    const id = this.editingId();
    if (editor === 'position' || editor === 'project') {
      if (!this.canLeaveEditor()) return;
      this.closeEditor();
    }
    this.locale.set(locale);
    if (editor === 'position') this.editPosition(id || undefined);
    if (editor === 'project') this.editProject(id || undefined);
  }


  closeEditor(): void {
    this.editor.set(null);
    this.editingId.set('');
    this.error.set('');
    this.status.set('');
  }

  editPage(): void {
    const page = this.catalog()?.pages.find((item) => item._id === this.pageId());
    if (!page) return;
    if (!this.begin('page', page._id)) return;
    this.pageForm.reset({
      titleEs: page.title.es, titleEn: page.title.en,
      eyebrowEs: page.eyebrow.es, eyebrowEn: page.eyebrow.en,
      headingEs: page.heading.es, headingEn: page.heading.en,
      descriptionEs: page.description.es, descriptionEn: page.description.en,
    });
  }

  async savePage(): Promise<void> {
    if (this.pageForm.invalid || !this.editingId()) return;
    const saved = await this.save('pages', this.pageForm.getRawValue(), 'Página guardada.');
    if (saved) this.pageForm.markAsPristine();
  }

  editSection(section?: Section): void {
    const next = Math.max(0, ...this.sections().map((item) => item.order)) + 10;
    if (!this.begin('section', section?._id)) return;
    this.sectionForm.reset(section ? {
      titleEs: section.title.es, titleEn: section.title.en,
      headingEs: section.heading.es || section.title.es, headingEn: section.heading.en || section.title.en,
      sidebarEs: section.sidebar?.es ?? '', sidebarEn: section.sidebar?.en ?? '',
      footerEs: section.footer?.es ?? '', footerEn: section.footer?.en ?? '',
      order: section.order, isPublished: section.isPublished,
      openCompanyCount: section.openCompanyCount ?? 3,
    } : { order: next });
  }

  editCompany(company?: Company): void {
    if (!this.begin('company', company?._id)) return;
    this.companyForm.reset(company ? {
      name: company.name, logoUrl: company.logoUrl, websiteEs: company.website.es, websiteEn: company.website.en,
    } : {});
  }

  editPosition(id?: string): void {
    const position = this.positions().find((item) => item._id === id);
    if (!this.begin('position', position?._id)) return;
    if (!position) {
      this.positionForm.reset();
      return;
    }
    const { title, description, tags, isPublished } = position.translations[this.locale()];
    const { startYear, endYear, featured, expandByDefault, parallelOrder } = position;
    this.positionForm.reset({
      title, description, tags: tags.join(', '), isPublished,
      startYear, endYear, featured, expandByDefault, parallelOrder,
    });
  }

  editProject(id?: string): void {
    const project = this.projects().find((item) => item._id === id);
    if (!this.begin('project', project?._id)) return;
    this.destination.setValue(this.sectionId());
    this.appearanceForm.reset(project?.appearance ?? initialAppearance);
    if (!project) {
      this.projectForm.reset();
      return;
    }
    const { title, description, tags, isPublished, category, url } = project.translations[this.locale()];
    this.projectForm.reset({ title, description, tags: tags.join(', '), isPublished, category, url, logoUrl: project.logoUrl });
  }

  async saveSection(): Promise<void> {
    if (this.sectionForm.invalid) return;
    const saved = await this.save('sections', {
      ...this.sectionForm.getRawValue(), pageId: this.pageId(),
    }, 'Sección guardada.');
    if (saved) this.sectionForm.markAsPristine();
    if (saved && this.sectionId() !== saved._id) {
      this.sectionId.set(saved._id);
      this.companyId.set('');
    }
  }

  async saveCompany(): Promise<void> {
    if (this.companyForm.invalid) return;
    const saved = await this.save('companies', {
      ...this.companyForm.getRawValue(), sectionId: this.sectionId(),
    }, 'Empresa guardada.');
    if (saved) {
      this.companyForm.markAsPristine();
      this.companyId.set(saved._id);
    }
  }

  async savePosition(): Promise<void> {
    if (this.positionForm.invalid) return;
    const value = this.positionForm.getRawValue();
    const saved = await this.save('positions', {
      ...value, locale: this.locale(), companyId: this.companyId(), tags: this.parseTags(value.tags),
    }, 'Puesto guardado.');
    if (saved) this.positionForm.markAsPristine();
  }

  async saveProject(): Promise<void> {
    if (this.projectForm.invalid) return;
    const value = this.projectForm.getRawValue();
    const saved = await this.save('projects', {
      ...value, locale: this.locale(), sectionId: this.sectionId(), tags: this.parseTags(value.tags),
    }, 'Proyecto guardado.');
    if (saved) this.projectForm.markAsPristine();
  }

  async saveAppearance(): Promise<void> {
    if (this.appearanceForm.invalid) return;
    const appearance = this.appearanceForm.getRawValue();
    const saved = await this.updateAppearance(appearance, 'Apariencia guardada.');
    if (saved) this.appearanceForm.markAsPristine();
  }

  async restoreAppearance(): Promise<void> {
    const saved = await this.updateAppearance(null, 'Estilo original restaurado.');
    if (saved) this.appearanceForm.reset(initialAppearance);
  }

  private updateAppearance(appearance: CardAppearance | null, message: string) {
    const id = this.editingId();
    if (!id || this.editor() !== 'project') return Promise.resolve(null);
    return this.submit('put', 'projects/' + encodeURIComponent(id) + '/appearance', { appearance }, message);
  }

  async moveProject(): Promise<void> {
    if (!this.editingId() || !this.destination.value || this.destination.value === this.sectionId() || this.isSaving()) return;
    if (!this.confirmDiscard()) return;
    const saved = await this.submit('put', 'projects/' + this.editingId() + '/section', {
      sectionId: this.destination.value,
    }, 'Proyecto movido.');
    if (saved) {
      this.editor.set(null);
      this.editingId.set('');
    }
  }

  title(translations: Localized<Translation>): string {
    return translations[this.locale()].title || translations[this.locale() === 'es' ? 'en' : 'es'].title;
  }

  pageTitle(id: string): string {
    return this.catalog()?.pages.find((page) => page._id === id)?.title[this.locale()] ?? id;
  }

  logout(): void {
    this.auth.logout();
    void this.router.navigateByUrl('/login');
  }

  private begin(editor: Editor, id = ''): boolean {
    if (!this.canLeaveEditor()) return false;
    this.editor.set(editor);
    this.editingId.set(id);
    this.error.set('');
    this.status.set('');
    requestAnimationFrame(() => {
      const title = document.getElementById('local-editor-title');
      title?.focus({ preventScroll: true });
      if (matchMedia('(max-width: 1010px)').matches) {
        title?.closest('section')?.scrollIntoView({ block: 'start' });
      }
    });
    return true;
  }

  private parseTags(value: string): string[] {
    return value.split(',').map((tag) => tag.trim()).filter(Boolean);
  }

  private headers() {
    return { headers: new HttpHeaders({ Authorization: 'Bearer ' + (this.auth.getToken() ?? '') }) };
  }

  private async refresh() {
    this.catalog.set(await firstValueFrom(this.http.get<Catalog>(this.endpoint + '/catalog', this.headers())));
  }

  private async save(resource: string, value: object, message: string) {
    const id = this.editingId();
    const saved = await this.submit(id ? 'put' : 'post', id ? resource + '/' + encodeURIComponent(id) : resource, value, message);
    if (saved) this.editingId.set(saved._id);
    return saved;
  }

  private async submit(method: 'post' | 'put', path: string, value: object, message: string) {
    if (this.isSaving()) return null;
    this.isSaving.set(true);
    this.error.set('');
    this.status.set('');
    try {
      const url = this.endpoint + '/' + path;
      const saved = await firstValueFrom(this.http.request<{ _id: string }>(method, url, {
        ...this.headers(), body: value,
      }));
      await this.refresh();
      this.status.set(message);
      return saved;
    } catch (error) {
      this.error.set(error instanceof HttpErrorResponse && typeof error.error?.message === 'string'
        ? error.error.message : 'No se pudo guardar. Vuelve a intentarlo.');
      return null;
    } finally {
      this.isSaving.set(false);
    }
  }
}
